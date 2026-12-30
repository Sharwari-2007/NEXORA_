import { trDept, trStatus } from './i18n';

export function getSpeechLang(lang) {
  if (lang === 'mr') return 'mr-IN';
  if (lang === 'hi') return 'hi-IN';
  return 'en-IN';
}

export function speakText(text, lang = 'en') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = getSpeechLang(lang);
    utter.rate = 0.98;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech synthesis errors on unsupported browsers
  }
}

export function buildStatusSpeech(g, lang = 'en') {
  const dept = trDept(g.department, lang);
  const status = trStatus(g.status, lang);
  if (lang === 'mr') {
    return `तक्रार क्रमांक ${g.id}. सद्यस्थिती ${status}. विभाग ${dept}. कालावधी ${g.sla_days} दिवस.`;
  }
  if (lang === 'hi') {
    return `शिकायत संख्या ${g.id}। वर्तमान स्थिति ${status}। विभाग ${dept}। समय-सीमा ${g.sla_days} दिन।`;
  }
  return `Case ${g.id}. Status is ${status}. Assigned department is ${dept}. SLA is ${g.sla_days} days.`;
}

export function buildVoiceConfirmation(parsed, lang = 'en') {
  const dept = trDept(parsed.department, lang);
  if (lang === 'mr') {
    return `तक्रार तपशील भरले आहेत. विभाग ${dept}.`;
  }
  if (lang === 'hi') {
    return `शिकायत विवरण भर दिया गया है। विभाग ${dept}।`;
  }
  return `Form auto-filled for ${parsed.category}, routed to ${dept}.`;
}
