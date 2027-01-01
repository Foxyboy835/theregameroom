export async function resolve(specifier, context, next) {
  if (specifier === 'cloudflare:workers') {
    return { url: new URL('./cloudflare-workers-stub.js', import.meta.url).href, shortCircuit: true };
  }
  return next(specifier, context);
}
