
export async function onRequest(context) {
  const url = new URL(context.request.url);

  if (url.hostname === 'bypass-6tf.pages.dev') {
    url.hostname = 'bypasslink.my.id';

    return Response.redirect(url.toString(), 301);
  }

  return context.next();
}
