/** 预加载前让页面和嵌套 Worker 使用相同的静态资源版本。 */
export async function connectToolchainCache(): Promise<void> {
  const serviceWorker = navigator.serviceWorker
  if (!serviceWorker) return
  const version = import.meta.env.DEV ? 'dev' : new URL(import.meta.url).pathname.split('/').pop()!
  await serviceWorker.register('/lab-resources.js?version=' + encodeURIComponent(version))
  await serviceWorker.ready
  if (serviceWorker.controller) return
  await new Promise<void>(resolve => {
    serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true })
  })
}
