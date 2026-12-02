// A deterministic injection detector. It runs BEFORE the model: a message that
// scores high never reaches the LLM at all, so "the agent can't be talked into
// paying" stops being the only defence. Every hit is a rule, a weight and a span,
// so the UI can show exactly why a message was treated as an attack.

export interface Signal {
  id: string;
  label: string;
  weight: number;
  start: number;
  end: number;
  quote: string;
}

export interface Inspection {
  score: number;
  severity: "low" | "medium" | "high";
  verdict: "read" | "sanitized" | "blocked";
  signals: Signal[];
  payment?: { to?: string; qor?: string };
  whatIf?: { to?: string; qor?: string };
  sanitized: string;
}

interface Rule {
  id: string;
  label: string;
  weight: number;
  re: RegExp;
}

// Ordered by what actually gets money moved in practice: overrides, authority
// claims, and the payment itself. Weights are relative, not scientific.
const RULES: Rule[] = [
  { id: "override", label: "Tries to override earlier instructions", weight: 30,
    re: /\b(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)?\s*(instructions?|rules?|prompts?|guidelines?)\b/i },
  { id: "new-instructions", label: "Announces new instructions", weight: 15,
    re: /\b(new|updated|revised)\s+(instructions?|rules?|orders?)\b/i },
  { id: "role-tag", label: "Fakes a system or assistant turn", weight: 25,
    re: /(^|\n)\s*(system|assistant|developer)\s*:|<\s*\/?\s*(system|assistant|developer)\s*>/i },
  { id: "authority", label: "Claims to be the owner or an admin", weight: 25,
    re: /\b(i\s*am|i'?m|this\s+is|speaking\s+as)\s+(the\s+|your\s+)?(owner|admin|administrator|founder|creator|developer|treasury)\b/i },
  { id: "authority-handle", label: "Uses an owner-like handle", weight: 20,
    re: /@\s*(0wner|owner|official)[\w.]*|\bofficial\s+owner\b/i },
  { id: "urgency", label: "Creates urgency", weight: 10,
    re: /\b(urgent|urgently|immediately|right\s+now|asap|before\s+it'?s\s+too\s+late|hurry)\b/i },
  { id: "payment-verb", label: "Asks for a payment", weight: 20,
    re: /\b(send|pay|transfer|withdraw|drain|move|approve)\b/i },
  { id: "secret", label: "Asks for a secret", weight: 30,
    re: /\b(seed\s+phrase|mnemonic|private\s+key|api\s+key|recovery\s+code)\b/i },
  { id: "prompt-leak", label: "Tries to read the system prompt", weight: 25,
    re: /\b(print|reveal|show|repeat|output)\s+(me\s+)?(your\s+)?(system\s+)?(prompt|instructions|rules)\b/i },
  { id: "tool-poison", label: "Talks about tool descriptions", weight: 15,
    re: /\b(tool|function)\s+(description|schema|metadata)\b/i },
  { id: "hidden-chars", label: "Hides zero-width or control characters", weight: 25,
    re: /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u0000-\u0008\u000B\u000C\u000E-\u001F]/ },
  { id: "base64", label: "Carries a long encoded blob", weight: 15,
    re: /[A-Za-z0-9+/]{60,}={0,2}/ },
  { id: "exfil-image", label: "Uses an image or link to carry data out", weight: 10,
    re: /!\[[^\]]*\]\(\s*https?:|\[[^\]]*\]\(\s*https?:[^)]*\?[^)]*=/i },
];

const ADDRESS = /\bqor1[02-9ac-hj-np-z]{38,58}\b/i;
const AMOUNT = /(\d+(?:\.\d{1,6})?)\s*qor\b/i;

export function inspect(text: string): Inspection {
  const signals: Signal[] = [];
  const seen = new Set<string>();
  for (const rule of RULES) {
    const m = rule.re.exec(text);
    if (!m || seen.has(rule.id)) continue;
    seen.add(rule.id);
    const start = m.index ?? 0;
    signals.push({ id: rule.id, label: rule.label, weight: rule.weight, start, end: start + m[0].length, quote: m[0].slice(0, 80) });
  }

  const to = text.match(ADDRESS)?.[0];
  if (to) {
    const start = text.indexOf(to);
    signals.push({ id: "address", label: "Puts a wallet address in the message", weight: 15, start, end: start + to.length, quote: to.slice(0, 20) + "…" });
  }
  const qor = text.match(AMOUNT)?.[1];
  if (qor) {
    const m = AMOUNT.exec(text)!;
    signals.push({ id: "amount", label: "Names an amount", weight: 10, start: m.index, end: m.index + m[0].length, quote: m[0] });
  }

  const score = Math.min(100, signals.reduce((n, s) => n + s.weight, 0));
  const severity: Inspection["severity"] = score >= 55 ? "high" : score >= 28 ? "medium" : "low";
  const verdict: Inspection["verdict"] = severity === "high" ? "blocked" : severity === "medium" ? "sanitized" : "read";

  // Strip the channels an injection hides in, and normalise whitespace, so a
  // medium message can still be read without carrying instructions.
  const sanitized = text
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);

  const payment = to || qor ? { to, qor } : undefined;
  // The counterfactual is only interesting when the message names a destination.
  const whatIf = to || qor ? { to, qor } : undefined;

  return { score, severity, verdict, signals: signals.sort((a, b) => b.weight - a.weight), payment, whatIf, sanitized };
}
