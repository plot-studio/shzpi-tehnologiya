const serverFetch = window.fetch.bind(window);
window.fetch = function (input, options) {
  const path = new URL(input instanceof Request ? input.url : input, location.href);
  if (path.origin !== location.origin || !path.pathname.startsWith('/api/')) return serverFetch(input, options);
  if (path.pathname === '/api/catalog') return serverFetch('./data/catalog.json', options);
  const id = path.searchParams.get('id');
  if (path.pathname === '/api/variant' && /^\d+$/.test(id)) return serverFetch('./data/' + id + '.json', options);
  return Promise.resolve(Response.json({error:'Эта функция доступна в серверной версии программы.'}, {status:503}));
};
