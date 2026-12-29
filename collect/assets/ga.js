// Google Analytics (the existing ALGO Tables property). Each table is its own page, so each view counts.
// A shared watchlist link carries the list after #add=. Take it out of the address before anything is measured,
// so what someone watches is never sent to Analytics; app.js asks about it from here.
if (location.hash.startsWith('#add=')) {
  window.watchAdd = location.hash.slice(5);
  history.replaceState(history.state, '', location.pathname + location.search);
}
window.dataLayer = window.dataLayer || [];
function gtag() {
  window.dataLayer.push(arguments);
}
gtag('js', new Date());
gtag('config', 'G-06STK04RPZ');
