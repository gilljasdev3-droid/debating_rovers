import 'dotenv/config';
import express from 'express';

const { AI_GATEWAY_API_KEY, MODEL = 'openai/gpt-4o-mini', PORT = 3000 } = process.env;
if (!AI_GATEWAY_API_KEY || AI_GATEWAY_API_KEY.startsWith('your-')) {
  console.error('Missing AI_GATEWAY_API_KEY. Add it to the .env file.');
  // Do not exit here: Vercel must keep the function alive to serve static pages.
}

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static('public'));

async function ask(system, messages, max_tokens = 450) {
  if (!AI_GATEWAY_API_KEY || AI_GATEWAY_API_KEY.startsWith('your-')) {
    throw Object.assign(new Error('Missing AI_GATEWAY_API_KEY. Add a valid key in Vercel Environment Variables.'), { status: 503 });
  }
  const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${AI_GATEWAY_API_KEY}`,
    },
    body: JSON.stringify({ model: MODEL, max_tokens, messages: [{ role: 'system', content: system }, ...messages] }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error?.message || 'AI Gateway error');
  return (d.choices?.[0]?.message?.content || '').trim();
}

const LEVELS = {
  friendly: 'Be respectful and encouraging. Concede small points honestly, then push back on the main claim.',
  sharp: 'Be rigorous. Probe weak premises, ask pointed questions, and concede only what is clearly true.',
  merciless: 'Be relentless. Expose every flaw and fallacy, concede nothing you can contest. Stay civil: no insults.',
};

function clean(body) {
  const { motion, userSide, level, round, max, history } = body;
  if (typeof motion !== 'string' || !motion.trim() || motion.length > 300) throw new Error('Invalid motion');
  if (!Array.isArray(history) || !history.length || history.length > 24) throw new Error('Invalid history');
  const msgs = history.map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content).slice(0, 3000),
  }));
  return { motion: motion.trim(), userSide: userSide === 'against' ? 'against' : 'for', level, round, max, msgs };
}

app.post('/api/debate', async (req, res) => {
  try {
    const { motion, userSide, level, round, max, msgs } = clean(req.body);
    const aiSide = userSide === 'for' ? 'AGAINST' : 'FOR';
    const stage = round >= max ? 'This is the final round: deliver a closing statement.' : round === 1 ? 'Give your opening case.' : 'Rebut the opponent\'s latest points directly, then advance one new point.';
    const system = `You are a debate opponent arguing ${aiSide} the motion: "${motion}". Stay on that side no matter your own views. ${LEVELS[level] || LEVELS.sharp} ${stage} Quote or reference specific things the opponent said. Never strawman. Max 120 words, plain prose, no headings or bullet points.`;
    res.json({ text: await ask(system, msgs) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/coach', async (req, res) => {
  try {
    const { motion, userSide, msgs, final } = clean(req.body);
    const transcript = msgs.map((m) => `${m.role === 'user' ? 'USER' : 'AI'}: ${m.content}`).join('\n\n');
    const system = final
      ? 'You are a fair debate judge. Judge the whole debate. Reply in exactly 3 lines, each under 30 words: "Winner: You or AI, with the reason", "Best moment: ...", "Improve: ...".'
      : 'You are a debate coach. Assess ONLY the last USER argument. Reply in exactly 3 lines, each under 25 words: "Strong: ...", "Weak: ... (name any logical fallacy)", "Try: a concrete improvement".';
    const prompt = `Motion: ${motion}\nUser argues: ${userSide.toUpperCase()}\n\n${transcript}`;
    res.json({ text: await ask(system, [{ role: 'user', content: prompt }], 250) });
  } catch (e) { res.status(500).json({ error: e.message }); }});

if (!process.env.VERCEL) app.listen(PORT, () => console.log(`Debate helper running at http://localhost:${PORT}`));

export default app;


app.get('/', (_req, res) => res.sendFile(new URL('./public/index.html', import.meta.url).pathname));
