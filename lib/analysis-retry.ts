// Keep a successful step until the caller finishes the next write. A rejected
// step is retryable. Concurrent clicks share the same in-flight promise.
export function retainStep<T>() {
  let current: {key:string; value:Promise<T>} | undefined;
  return {
    run(key:string, work:()=>Promise<T>) {
      if (current?.key === key) return current.value;
      const value = Promise.resolve().then(work);
      current = {key,value};
      void value.catch(()=>{ if(current?.value === value) current=undefined; });
      return value;
    },
    clear(key:string) { if(current?.key === key) current=undefined; }
  };
}
