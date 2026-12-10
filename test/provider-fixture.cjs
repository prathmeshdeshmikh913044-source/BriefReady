// Loaded only by tests with --require. The production server has no simulated-provider switch.
const realFetch = global.fetch;
let extractionAttempts = 0;
let timedOut = false;
global.fetch = async function (url, options) {
  if (!String(url).startsWith('https://generativelanguage.googleapis.com/'))
    return realFetch(url, options);
  const prompt = JSON.parse(options.body),
    data = JSON.parse(prompt.contents[0].parts[0].text);
  let result;
  if (data.claims) {
    result = { verified: data.claims.map((c) => c.id) };
  } else if (data.request) {
    const text = data.request;
    if (process.env.BR_SMOKE_TRANSIENT === '1' && ++extractionAttempts <= 2)
      return new Response('{}', { status: 503 });
    if (text.includes('PROVIDER-ERROR')) return new Response('{}', { status: 503 });
    if (text.includes('RETRY-AFTER-LIMIT')) {
      return new Response('{}', { status: 503, headers: { 'Retry-After': '90' } });
    }
    if (text.includes('PROVIDER-TIMEOUT') || (text.includes('RECOVER-TIMEOUT') && !timedOut)) {
      timedOut = true;
      throw new DOMException('Simulated upstream timeout', 'TimeoutError');
    }
    if (text.includes('BROKEN-JSON')) return new Response('{}', { status: 200 });
    function item(title, status, quote, question, rank) {
      const start = quote ? text.indexOf(quote) : null;
      return {
        title,
        status,
        quote,
        start,
        end: quote ? start + quote.length : null,
        question,
        rank
      };
    }
    result = {
      items: [
        item('College website', 'Confirmed', 'Build a college website.'),
        item('Mobile app', 'Out of scope', 'We do not want a mobile app.'),
        item(
          'Payments',
          'Unclear',
          'We may add payments later.',
          'Should payments be included in release one?',
          1
        ),
        item(
          'Budget',
          'Unclear',
          'Budget and launch date are still undecided.',
          'What budget is approved?',
          2
        ),
        item(
          'Launch date',
          'Unclear',
          'Budget and launch date are still undecided.',
          'What is the target launch date?',
          3
        ),
        item('Pages', 'Missing', null, 'Which pages belong in the first release?', 4),
        item('Acceptance', 'Missing', null, 'What will make the website ready for acceptance?', 5)
      ]
    };
  } else {
    const payment = data.eligible.find((i) => i.title === 'Payments');
    const negative = /do not include/i.test(data.reply);
    result = {
      changes:
        payment && /stripe|payments/i.test(data.reply)
          ? [
              {
                id: payment.id,
                status: negative ? 'Out of scope' : 'Confirmed',
                quote: data.reply,
                start: 0,
                end: data.reply.length
              }
            ]
          : []
    };
  }
  return Response.json({
    candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }]
  });
};
