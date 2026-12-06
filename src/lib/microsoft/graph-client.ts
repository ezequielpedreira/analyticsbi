/**
 * Cliente HTTP mínimo para Microsoft Graph v1.0:
 * - retry com exponential backoff + jitter em 429/503/504 e falhas de rede
 * - respeita Retry-After
 * - paginação por @odata.nextLink
 * - erros tipados preservando innerError.code (nunca ramificar pela mensagem)
 */
export const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

export class GraphError extends Error {
  constructor(public readonly status: number, public readonly code: string, public readonly innerCode: string | null, message: string) {
    super(message);
  }
  get retryable() { return this.status === 429 || this.status === 503 || this.status === 504; }
}

export interface GraphClientOptions {
  getAccessToken: () => Promise<string>;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  baseDelayMs?: number;
}

export class GraphClient {
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;

  constructor(private readonly opts: GraphClientOptions) {
    this.fetchFn = opts.fetchFn ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxAttempts = opts.maxAttempts ?? 5;
    this.baseDelayMs = opts.baseDelayMs ?? 500;
  }

  async request(pathOrUrl: string, init: { accept?: string; method?: string; body?: unknown } = {}): Promise<Response> {
    const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `${GRAPH_BASE}${pathOrUrl}`;
    if (!url.startsWith("https://graph.microsoft.com/")) throw new Error("graph_url_not_allowed");
    let lastErr: unknown;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const token = await this.opts.getAccessToken();
        const res = await this.fetchFn(url, {
          method: init.method ?? "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: init.accept ?? "application/json",
            ...(init.body ? { "Content-Type": "application/json" } : {}),
          },
          body: init.body ? JSON.stringify(init.body) : undefined,
        });
        if (res.ok) return res;
        const err = await toGraphError(res);
        if (!err.retryable || attempt === this.maxAttempts) throw err;
        await this.sleep(retryDelay(res, attempt, this.baseDelayMs));
        lastErr = err;
      } catch (e) {
        if (e instanceof GraphError) throw e;
        lastErr = e; // erro de rede
        if (attempt === this.maxAttempts) break;
        await this.sleep(backoff(attempt, this.baseDelayMs));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("graph_request_failed");
  }

  async json<T>(path: string): Promise<T> {
    return (await this.request(path)).json() as Promise<T>;
  }

  async text(path: string, accept: string): Promise<string> {
    return (await this.request(path, { accept })).text();
  }

  /** Itera páginas até maxPages (proteção contra loops/volume excessivo). */
  async *paginate<T>(path: string, maxPages = 20): AsyncGenerator<T[]> {
    let next: string | undefined = path;
    let pages = 0;
    while (next && pages < maxPages) {
      const page: { value?: T[]; "@odata.nextLink"?: string } = await this.json(next);
      yield page.value ?? [];
      next = page["@odata.nextLink"];
      pages++;
    }
  }
}

function backoff(attempt: number, base: number) {
  const exp = base * 2 ** (attempt - 1);
  return Math.min(30_000, exp + Math.floor(Math.random() * base));
}

function retryDelay(res: Response, attempt: number, base: number) {
  const ra = res.headers.get("Retry-After");
  const secs = ra ? Number(ra) : NaN;
  return Number.isFinite(secs) ? Math.min(120_000, secs * 1000) : backoff(attempt, base);
}

async function toGraphError(res: Response): Promise<GraphError> {
  const body = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string; innerError?: { code?: string }; innererror?: { code?: string } } };
  const inner = body.error?.innerError?.code ?? body.error?.innererror?.code ?? null;
  return new GraphError(res.status, body.error?.code ?? String(res.status), inner, body.error?.message ?? res.statusText);
}
