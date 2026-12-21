// Preload in the E2E API process to exercise profile lookups without network access.
const fetch = globalThis.fetch;
const profileUrl = 'https://api.mojang.com/users/profiles/minecraft/';

globalThis.fetch = async (input, init) => {
  switch (input) {
    case `${profileUrl}Notch`:
      return Response.json({ id: '069a79f444e94726a5befca90e38aaf5', name: 'Notch' });
    case `${profileUrl}e2e_no_such_880`:
      return new Response(null, { status: 404 });
    default:
      return fetch(input, init);
  }
};
