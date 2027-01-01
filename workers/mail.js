export default {
  async fetch(request, env) {
    if (
      request.method !== "POST" ||
      request.url !== "https://mail.internal/code"
    )
      return new Response(null, { status: 404 });
    const { email, code, origin, purpose } = await request.json();
    if (
      origin !== "https://zc-example-shop-cms.zudolab.dev" ||
      purpose ||
      !/^[^\s@]+@[^\s@]+$/.test(email) ||
      !/^[\w-]{10,128}$/.test(code)
    )
      return new Response(null, {
        status: 400,
        headers: { "x-composer-mail-handoff": "rejected" },
      });
    await env.SEND.send({
      to: email,
      from: env.FROM,
      subject: "Nightjar Supply sign-in",
      text: "Return to the original form within 15 minutes and enter " + code,
    });
    return new Response(null, { status: 204 });
  },
};
