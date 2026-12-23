import type { Lang } from '../i18n';

// Built-in Web Speech API Cantonese (zh-HK) / English cheerful voice announcer
class VoiceAnnouncer {
  public enabled = true;
  private voices: SpeechSynthesisVoice[] = [];

  constructor() {
    if (typeof window === 'undefined') return;
    const saved = localStorage.getItem('rummikub_voice');
    if (saved === 'off') this.enabled = false;

    if ('speechSynthesis' in window) {
      const load = () => {
        this.voices = window.speechSynthesis.getVoices();
      };
      load();
      window.speechSynthesis.onvoiceschanged = load;
    }
  }

  setEnabled(val: boolean) {
    this.enabled = val;
    localStorage.setItem('rummikub_voice', val ? 'on' : 'off');
    if (!val && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  private pickVoice(lang: Lang): SpeechSynthesisVoice | null {
    if (this.voices.length === 0 && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.voices = window.speechSynthesis.getVoices();
    }
    if (lang === 'zh') {
      return (
        this.voices.find((v) => v.lang.toLowerCase() === 'zh-hk') ||
        this.voices.find((v) => v.lang.toLowerCase().includes('hk') || v.name.includes('Cantonese')) ||
        this.voices.find((v) => v.lang.toLowerCase().startsWith('zh-tw')) ||
        this.voices.find((v) => v.lang.toLowerCase().startsWith('zh')) ||
        null
      );
    }
    return (
      this.voices.find((v) => v.lang.toLowerCase() === 'en-us') ||
      this.voices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
      null
    );
  }

  speak(text: string, lang: Lang) {
    if (!this.enabled) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      const voice = this.pickVoice(lang);
      if (voice) utter.voice = voice;
      utter.lang = lang === 'zh' ? 'zh-HK' : 'en-US';
      utter.rate = 1.05;
      utter.pitch = 1.12;
      utter.volume = 0.9;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speech synthesis restrictions
    }
  }
}

export const voiceFX = new VoiceAnnouncer();

export type DialogueKind = 'ai_play' | 'ai_big_play' | 'ai_draw' | 'ai_one_left' | 'ai_praise';

const AI_LINES: Record<Lang, Record<DialogueKind, string[]>> = {
  zh: {
    ai_play: ['睇我呢手！✨', '放好晒啦～😄', '接招啦！🎯', '輕鬆出牌！🐾'],
    ai_big_play: ['嘩！大爆發呀！🔥', '一次出咁多隻！😎', '魔力全開！🌈'],
    ai_draw: ['哎呀要抽牌添 😅', '抽隻靚牌先～🃏', '下鋪一定出到！💪'],
    ai_one_left: ['仲差一隻就贏啦！😆', '最後一隻牌！⚡'],
    ai_praise: ['嘩！你好犀利呀！👏', '勁呀！好叻！🌟', '點解你咁快嘅！😮'],
  },
  en: {
    ai_play: ['Watch this! ✨', 'Easy peasy! 😄', 'Here we go! 🎯', 'Nice set! 🐾'],
    ai_big_play: ['Boom! Big combo! 🔥', 'Magic burst! 🌈', 'Unstoppable! 😎'],
    ai_draw: ['Oops, drawing one 😅', 'Lucky tile please! 🃏', 'Next turn! 💪'],
    ai_one_left: ['Only 1 tile left! 😆', 'Almost won! ⚡'],
    ai_praise: ['Wow, amazing move! 👏', 'So smart! 🌟', 'Whoa, nice! 😮'],
  },
};

export function pickAIDialogue(kind: DialogueKind, lang: Lang): string {
  const list = AI_LINES[lang][kind];
  return list[Math.floor(Math.random() * list.length)];
}
