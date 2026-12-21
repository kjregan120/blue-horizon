/**
 * Keeps iPhones from zooming the page mid-flight. Safari ignores
 * "user-scalable=no", so quick taps or two thumbs can read as a zoom.
 */
const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!;
const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.02;

export function preventZoom() {
  // Once zoomed in, let every gesture through: pinching is the way back out.
  const block = (e: Event) => { if (e.cancelable && !zoomed()) e.preventDefault(); };
  const active = { passive: false };

  // Safari's own pinch events, and two moving fingers anywhere.
  for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, block, active);
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) block(e); }, active);
  // Quick taps on the controls or the sky between them. Those listen to pointer
  // events, which still arrive; menus need their clicks, so they are left alone.
  for (const id of ['touch', 'game']) document.getElementById(id)!.addEventListener('touchstart', block, active);

  // If a zoom gets through anyway, ask for normal size again and allow a pinch out.
  const normal = viewport.content;
  window.visualViewport?.addEventListener('resize', () => {
    const on = zoomed();
    if (on === document.documentElement.classList.contains('zoomed')) return;
    document.documentElement.classList.toggle('zoomed', on);
    viewport.content = on ? normal.replace('maximum-scale=1', 'minimum-scale=1, maximum-scale=1') : normal;
  });
}
