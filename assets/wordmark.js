const wordmark = document.querySelector('.site-wordmark');
const masthead = wordmark?.closest('header');
if (masthead) {
  let previous = Math.max(0, window.scrollY);
  let anchor = previous;
  let direction = 0;
  let frame = 0;
  window.addEventListener('scroll', () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      const nextDirection = Math.sign(y - previous);
      if (nextDirection && nextDirection !== direction) {
        direction = nextDirection;
        anchor = previous;
      }
      if (y < 16 || (direction < 0 && anchor - y >= 20)) {
        masthead.classList.remove('brand-compact');
      } else if (direction > 0 && y > 64 && y - anchor >= 24) {
        masthead.classList.add('brand-compact');
      }
      previous = y;
    });
  }, { passive: true });
}
