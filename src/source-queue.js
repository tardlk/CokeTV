export const sourceAbortError = signal => Object.assign(
    new Error(signal?.reason?.name === 'TimeoutError' ? '搜索超时' : '客户端已取消源请求'),
    {statusCode: signal?.reason?.name === 'TimeoutError' ? 504 : 499},
);

// A worker remains serial. Only the oldest queued job of each source is
// eligible, preserving source state and refresh/action ordering.
export class SourceQueue {
    constructor() { this.jobs = []; this.running = false; this.closed = false; }

    run(execute, {key, priority = 2, signal} = {}) {
        if (this.closed) return Promise.reject(new Error('服务正在关闭'));
        if (signal?.aborted) return Promise.reject(sourceAbortError(signal));
        return new Promise((resolve, reject) => {
            const job = {execute, key, priority, resolve, reject};
            job.cleanup = () => signal?.removeEventListener('abort', job.abort);
            job.abort = () => {
                const index = this.jobs.indexOf(job);
                if (index < 0) return;
                this.jobs.splice(index, 1); job.cleanup(); reject(sourceAbortError(signal));
            };
            this.jobs.push(job);
            signal?.addEventListener('abort', job.abort, {once: true});
            if (signal?.aborted) job.abort();
            queueMicrotask(() => this.drain());
        });
    }

    async drain() {
        if (this.running || this.closed) return;
        this.running = true;
        try {
            while (this.jobs.length && !this.closed) {
                const seen = new Set(); let selected = null;
                for (const job of this.jobs) {
                    if (seen.has(job.key)) continue;
                    seen.add(job.key);
                    if (!selected || job.priority < selected.priority) selected = job;
                }
                this.jobs.splice(this.jobs.indexOf(selected), 1); selected.cleanup();
                try { selected.resolve(await selected.execute()); }
                catch (error) { selected.reject(error); }
            }
        } finally { this.running = false; }
    }

    close() {
        this.closed = true;
        for (const job of this.jobs.splice(0)) { job.cleanup(); job.reject(new Error('服务正在关闭')); }
    }
}

// Reply 'close' also fires after normal completion; only an unfinished reply
// means cancellation. IncomingMessage 'close' alone is not a disconnect.
export function sourceRequestSignals(app) {
    app.decorateRequest('sourceSignal', null);
    app.addHook('onRequest', async (request, reply) => {
        const controller = new AbortController(); request.sourceSignal = controller.signal;
        const cleanup = () => {
            request.raw.off('aborted', abort); reply.raw.off('close', close); reply.raw.off('finish', cleanup);
        };
        const abort = () => { cleanup(); controller.abort(); };
        const close = () => { if (!reply.raw.writableFinished) abort(); else cleanup(); };
        request.raw.once('aborted', abort); reply.raw.once('close', close); reply.raw.once('finish', cleanup);
        if (request.raw.aborted || reply.raw.destroyed) abort();
    });
}
