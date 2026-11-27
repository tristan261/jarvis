// Faux Groq : SSE au format OpenAI, 250 ms avant le 1er jeton, puis un jeton toutes les 30 ms.
const http = require('http');
const log = [];
http.createServer((req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'POST,GET,OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (req.url === '/log') { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); return res.end(JSON.stringify(log)); }
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const b = JSON.parse(body || '{}'); const user = (b.messages || []).slice(-1)[0]?.content || '';
    log.push({ model: b.model, stream: b.stream, max_tokens: b.max_tokens, effort: b.reasoning_effort, sys: (b.messages[0].content || '').length, n: b.messages.length, t: Date.now() });
    if (b.model === 'llama-3.1-8b-instant' || b.model === 'llama-3.3-70b-versatile') {
      res.writeHead(400, { ...cors, 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: `The model \`${b.model}\` has been decommissioned and is no longer supported.`, code: 'model_decommissioned' } }));
    }
    let text = "Certainement, Monsieur. Les étoiles naissent dans des nuages de gaz qui s'effondrent sous leur propre poids. Un spectacle plus patient que vous, si je puis me permettre.";
    if (/minuteur bizarre/.test(user)) text = "Voilà qui est fait, Monsieur.\n§§[{\"type\":\"minuteur\",\"url\":\"\",\"secondes\":90,\"texte\":\"thé\"}]";
    res.writeHead(200, { ...cors, 'content-type': 'text/event-stream' });
    const toks = text.match(/\S+\s*|\n/g);
    let i = 0;
    setTimeout(function next() {
      if (i < toks.length) { res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: toks[i++] } }] }) + '\n\n'); setTimeout(next, 30); }
      else { res.write('data: [DONE]\n\n'); res.end(); }
    }, 250);
  });
}).listen(8790, () => console.log('mock groq on 8790'));
