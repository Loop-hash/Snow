// Trener w słuchawkach: czyta podsumowania po polsku (systemowy syntezator mowy).
const native = () => window.SnowNative;

export class Coach {
  constructor(isOn) {
    this.isOn = isOn;
  }

  async say(text, force = false) {
    if (!force && !this.isOn()) return;
    const n = native();
    try {
      if (n && n.TextToSpeech && n.Capacitor.isNativePlatform()) {
        await n.TextToSpeech.speak({ text, lang: 'pl-PL', rate: 1.0, pitch: 1.0, volume: 1.0, category: 'playback', queueStrategy: 1 });
      } else if (window.speechSynthesis) {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'pl-PL';
        window.speechSynthesis.speak(u);
      }
    } catch (e) { /* brak syntezatora - trudno */ }
  }
}
