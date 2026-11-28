/* צלחת — public configuration only. Secrets live in the Cloudflare Worker.
   API_URL empty = smart help, reminders and cloud backup are hidden and the
   app runs fully offline on the phone.

   One code base, two apps (28.11): 'mom' (the original) and 'sis' (a second,
   pink app for an iPhone). deploy.py stamps
   mom; unstamped (local testing) it is 'mom', or ?flavor=sis.
   Both sites live on the same origin (danielhgit.github.io), so everything a
   browser keeps per origin is namespaced: IndexedDB name, localStorage key,
   cache prefix. The mother's names stay exactly as they were. */
(function () {
  const stamped = 'mom';
  let flavor = stamped.startsWith('__') ? 'mom' : stamped;
  if (stamped.startsWith('__')) {
    try { const q = new URLSearchParams(location.search).get('flavor'); if (q === 'sis') flavor = 'sis'; } catch (_) {}
  }
  const FLAVORS = {
    mom: {
      DB_NAME: 'momfood', LS_KEY: 'mf.settings',
      STEPS_APP: 'Samsung Health',        // where she reads her day's steps (movement card, tour, guide)
      REQ_FROM: 'מאמא',                    // "בקשות מאמא לצלחת" in the WhatsApp text
      AVOID_DEFAULT: null,                 // null = Calc.AVOID_SEED (her colitis list)
      DEFICITS: [[250, 'רגוע'], [500, 'מהיר יותר']], DEFICIT_DEFAULT: 500,
    },
    sis: {
      DB_NAME: 'sisfood', LS_KEY: 'sis.settings',
      STEPS_APP: 'אפליקציית הבריאות',
      REQ_FROM: '',
      AVOID_DEFAULT: [],                   // nothing she must not be offered
      // Daniel, 28.11: a gentle deficit of 200–300 a day (DECISIONS 70)
      DEFICITS: [[200, 'עדין'], [300, 'רגיל']], DEFICIT_DEFAULT: 300,
    },
  };
  window.CFG = {
    VERSION: '91f97d2c',
    NS: flavor,
    API_URL: 'https://tzalahat-api.daniel2009ha.workers.dev',
    VAPID_PUBLIC: 'BG0PEA4FQ1HPvcMrW1ORQQnXOiZWoys-xZ2g0jNpYjedvfbGSZDFcrgygBAqIeNbAsnK0AxunNfNORecBSDgiJg',       // Web Push public key (base64url)
    ...FLAVORS[flavor],
  };
  document.documentElement.classList.add('fl-' + flavor);
})();
