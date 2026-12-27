// Only the server's explicit busy response is safe to replay. Network errors,
// vendor throttling and the account quota are not evidence of a queued request.
function pause(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal?.reason); };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", abort, {once:true});
  });
}

export async function waitForAdmission(send:()=>Promise<Response>, signal?:AbortSignal, delay = pause) {
  for (let attempt=0;;attempt++) {
    signal?.throwIfAborted();
    const response = await send();
    if (response.status !== 429 || response.headers.get("X-Plant-AI-State") !== "pending" || attempt >= 20) return response;
    await response.body?.cancel();
    await delay(3000, signal);
  }
}
