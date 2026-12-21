/* Tiny stand-in for the Claude dashboard runtime, so src/page.html runs as a plain web page.
   Provides dash.data / dash.draw and claude.use('db'|'user') for the watchlist (kept in localStorage). */
(function () {
  const DATA = /*DATA*/ {};
  const WKEY = 'shipping-tracker.watchlist';
  const readWatch = () => { try { return JSON.parse(localStorage.getItem(WKEY)) || {}; } catch (e) { return {}; } };
  const writeWatch = (o) => { try { localStorage.setItem(WKEY, JSON.stringify(o)); } catch (e) { throw e; } };
  const drawers = {};
  const run = (name) => {
    const d = drawers[name];
    if (!d) return;
    document.querySelectorAll('[data-draw="' + name + '"]').forEach((el) => {
      if (typeof d.fn === 'function') d.fn(el);
      else {
        if (!el.__st) el.__st = d.fn.mount ? d.fn.mount(el) : undefined;
        else if (d.fn.update) d.fn.update(el, el.__st);
      }
    });
  };
  window.dash = {
    data(id) {
      if (id === 'watch') return { status: 'ok', data: Object.values(readWatch()) };
      return DATA[id] ? { status: 'ok', data: DATA[id] } : { status: 'missing', data: [] };
    },
    draw(name, fn) {
      if (fn) drawers[name] = { fn };
      run(name);
    },
  };
  const db = {
    doc(path) {
      const key = path.split('/').pop();
      return {
        async set(v) { const w = readWatch(); w[key] = v; writeWatch(w); run('watchtable'); },
        async delete() { const w = readWatch(); delete w[key]; writeWatch(w); run('watchtable'); },
      };
    },
  };
  window.claude = { use: async (n) => (n === 'db' ? db : { id: async () => 'local' }) };
})();
