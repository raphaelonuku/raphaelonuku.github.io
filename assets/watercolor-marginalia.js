(() => {
  const routes = {
    '/': [0, 4, 8],
    '/research/': [1, 5, 9],
    '/publications/': [2, 6, 10],
    '/writing/': [3, 7, 11],
    '/media/': [12, 13, 14],
    '/about/': [15, 16, 17],
    '/impact/': [18, 19, 20],
    '/contact/': [21, 22, 23]
  };
  const picks = routes[location.pathname];
  if (!picks) return;
  const sections = [...document.querySelectorAll('main > section:not(.hero):not(.contact)')];
  if (!sections.length) return;
  picks.forEach((index, n) => {
    const target = sections[n % sections.length];
    const sequence = Math.floor(n / sections.length);
    const perSection = Math.ceil(picks.length / sections.length);
    const spot = document.createElement('span');
    target.classList.add('watercolor-section');
    spot.className = 'watercolor-marginalia';
    spot.setAttribute('aria-hidden', 'true');
    spot.style.backgroundImage = `url('/assets/images/watercolor-sheet-${Math.floor(index / 8) + 1}.webp')`;
    spot.style.backgroundPosition = `${(index % 4) * 100 / 3}% ${Math.floor(index % 8 / 4) * 100}%`;
    spot.style.top = `${(sequence + 1) * 100 / (perSection + 1)}%`;
    spot.style.setProperty('--drift-delay', `${-n * 3}s`);
    if (sequence % 2) spot.classList.add('watercolor-marginalia-left');
    target.append(spot);
  });
})();
