// mcctl.mirolab.dev moved to www.mirolab.dev/mcctl/, which smallmiro/www publishes from this folder (#931).
// Keep every path and query so old links, search results and the OG image text still land on the right page.
export default {
  fetch(request) {
    const { pathname, search } = new URL(request.url);
    return Response.redirect(`https://www.mirolab.dev/mcctl${pathname}${search}`, 301);
  },
};
