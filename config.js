/* צלחת — public configuration only. Secrets live in the Cloudflare Worker.
   API_URL empty = smart help, reminders and cloud backup are hidden and the
   app runs fully offline on the phone. */
window.CFG = {
  VERSION: '1a6f1b7b',
  API_URL: 'https://tzalahat-api.daniel2009ha.workers.dev',
  STEPS_APP: 'Samsung Health',   // where she reads her day's steps (named in the movement card and guide)
  VAPID_PUBLIC: 'BG0PEA4FQ1HPvcMrW1ORQQnXOiZWoys-xZ2g0jNpYjedvfbGSZDFcrgygBAqIeNbAsnK0AxunNfNORecBSDgiJg',       // Web Push public key (base64url)
};
