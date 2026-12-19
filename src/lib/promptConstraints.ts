export type RatioValue = '9:16' | '16:9' | '1:1' | '4:5' | '3:4' | '21:9';

export interface ParsedPromptConstraints {
  isUrdu: boolean;
  forbidCaptions: boolean;
  forbidText: boolean;
  forbidMusic: boolean;
  forbidWhoosh: boolean;
  forbidEffects: boolean;
  forbidTransitions: boolean;
  naturalColor: boolean;
  muteOriginalAudio: boolean;
  keepOriginalAudio: boolean;
  forceCaptions: boolean;
  forceAutoCutSilence: boolean;
  forceNoSilenceCut: boolean;
  forceRatio: RatioValue | null;
  forceSpeed: number | null;
  forcePreset: string | null;
  forceCinemaBars: boolean;
  forceGrain: boolean;
  forceEnhance: boolean;
  forceFlipH: boolean;
  hardRules: string[];
}

const RTL_REGEX = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

function hasAny(lower: string, phrases: string[]): boolean {
  return phrases.some((p) => lower.includes(p));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWordAny(lower: string, words: string[]): boolean {
  return words.some((w) => {
    if (/[^\x00-\x7F]/.test(w) || w.includes(' ')) {
      return lower.includes(w);
    }
    return new RegExp(`\\b${escapeRegExp(w)}\\b`, 'i').test(lower);
  });
}

/**
 * Deterministic multilingual constraint parser (Urdu, Roman Urdu, Hindi, English).
 * Checks NEGATIONS first so phrases like "کیپشن ہٹا دو" or "remove captions"
 * NEVER falsely trigger positive caption/title rules.
 */
export function parsePromptConstraints(rawPrompt: string): ParsedPromptConstraints {
  const prompt = (rawPrompt || '').trim();
  const lower = prompt.toLowerCase();
  const isUrdu = RTL_REGEX.test(prompt);

  const captionNegations = [
    'remove caption',
    'remove the caption',
    'delete caption',
    'no caption',
    'without caption',
    'hide caption',
    'disable caption',
    'turn off caption',
    'drop caption',
    'skip caption',
    "don't add caption",
    'dont add caption',
    'do not add caption',
    'no sub',
    'remove sub',
    'without sub',
    'delete sub',
    'off caption',
    'caption off',
    'captions off',
    'subtitles off',
    'subtitle off',
    'no lyric',
    'remove lyric',
    // Roman Urdu
    'caption hata',
    'captions hata',
    'caption na ',
    'caption nahi',
    'captions nahi',
    'caption nai',
    'caption band',
    'caption khatam',
    'caption mat',
    'caption remove',
    'captions remove',
    'caption delete',
    'baghair caption',
    'bina caption',
    'subtitle hata',
    'subtitles hata',
    'subtitle nahi',
    'subtitles nahi',
    'subtitle na ',
    'subtitle band',
    // Urdu
    'کیپشن ہٹا',
    'کیپشنز ہٹا',
    'کیپشن نہیں',
    'کیپشن نہ ',
    'کیپشن نہ۔',
    'کیپشن نہ ہو',
    'کیپشن نہ لگ',
    'کیپشن بند',
    'کیپشن ختم',
    'کیپشن مت',
    'کیپشن ریموو',
    'کیپشن ڈیلیٹ',
    'کیپشن کے بغیر',
    'بغیر کیپشن',
    'کوئی کیپشن نہیں',
    'کوئی کیپشن نہ',
    'سب ٹائٹل ہٹا',
    'سب ٹائٹل نہیں',
    'سب ٹائٹل نہ',
    'سب ٹائٹل بند',
    'سبٹائٹل ہٹا',
    'سبٹائٹل نہیں',
    'بغیر سب ٹائٹل',
    // Hindi
    'कैप्शन हटा',
    'कैप्शन नहीं',
    'कैप्शन बंद',
    'कैप्शन मत',
    'बिना कैप्शन',
    'सबटाइटल हटा',
    'सबटाइटल नहीं',
    'बिना सबटाइटल',
  ];

  const textNegations = [
    'remove text',
    'remove the text',
    'delete text',
    'no text',
    'without text',
    "don't add text",
    'dont add text',
    'do not add text',
    'no title',
    'remove title',
    'without title',
    'delete title',
    'no hook text',
    'no overlay',
    'remove overlay',
    'no words',
    'no writing',
    'clean screen',
    'clean video',
    'text off',
    'title off',
    'no heading',
    'no label',
    // Roman Urdu
    'text hata',
    'text nahi',
    'text na ',
    'text band',
    'text khatam',
    'text mat',
    'baghair text',
    'bina text',
    'title hata',
    'title nahi',
    'title na ',
    'likhai nahi',
    'likhai hata',
    'kuch na likh',
    'koi text nahi',
    'koi title nahi',
    // Urdu
    'ٹیکسٹ ہٹا',
    'ٹیکسٹ نہیں',
    'ٹیکسٹ نہ',
    'ٹیکسٹ بند',
    'ٹیکسٹ ختم',
    'ٹیکسٹ مت',
    'ٹیکسٹ کے بغیر',
    'بغیر ٹیکسٹ',
    'کوئی ٹیکسٹ نہیں',
    'کوئی ٹیکسٹ نہ',
    'ٹائٹل ہٹا',
    'ٹائٹل نہیں',
    'ٹائٹل نہ',
    'ٹائٹل بند',
    'بغیر ٹائٹل',
    'لکھائی نہیں',
    'لکھائی ہٹا',
    'لکھائی نہ',
    'لکھنا نہیں',
    'کچھ نہ لکھ',
    'کچھ مت لکھ',
    'کوئی لکھائی نہیں',
    'کوئی لکھائی نہ',
    'صاف ویڈیو',
    // Hindi
    'टेक्स्ट हटा',
    'टेक्स्ट नहीं',
    'टेक्स्ट मत',
    'बिना टेक्स्ट',
    'टाइटल हटा',
    'टाइटल नहीं',
    'कुछ मत लिखो',
    'कुछ न लिखो',
  ];

  // Trailing edge Urdu phrase checks (e.g. "کیپشن نہ")
  const trimmedEndsCaptionNo =
    /(?:کیپشن|کیپشنز|سب\s*ٹائٹل|caption|captions|subtitle|subtitles)\s*(?:نہ|نہیں|ہٹا|بند|ختم|مت|nahi|nai|na|hata|hatado|hatao|off|band|remove)/i.test(
      prompt
    );
  const trimmedEndsTextNo =
    /(?:ٹیکسٹ|ٹائٹل|لکھائی|text|title|overlay)\s*(?:نہ|نہیں|ہٹا|بند|ختم|مت|nahi|nai|na|hata|hatado|hatao|off|band|remove)/i.test(
      prompt
    );

  const forbidCaptions = hasAny(lower, captionNegations) || trimmedEndsCaptionNo;
  const wantsExplicitTitleKeep = hasAny(lower, [
    'add title',
    'keep title',
    'only title',
    'with title',
    'ٹائٹل لگا',
    'ٹائٹل رکھ',
    'صرف ٹائٹل',
  ]);
  const forbidText =
    hasAny(lower, textNegations) ||
    trimmedEndsTextNo ||
    (forbidCaptions && !wantsExplicitTitleKeep);

  const musicNegations = [
    'no music',
    'remove music',
    'without music',
    'delete music',
    'mute music',
    'music off',
    'no beat',
    'remove beat',
    'without beat',
    'no bgm',
    'no background music',
    'no song',
    'remove song',
    'no soundtrack',
    "don't add music",
    'dont add music',
    'only original audio',
    'only original sound',
    'just original audio',
    // Roman Urdu
    'music hata',
    'music nahi',
    'music nai',
    'music na ',
    'music band',
    'music khatam',
    'music mat',
    'baghair music',
    'bina music',
    'beat hata',
    'beat nahi',
    'gana nahi',
    'gana hata',
    'song hata',
    'song nahi',
    'sirf asal awaz',
    // Urdu
    'میوزک ہٹا',
    'میوزک نہیں',
    'میوزک نہ',
    'میوزک بند',
    'میوزک ختم',
    'میوزک مت',
    'میوزک کے بغیر',
    'بغیر میوزک',
    'کوئی میوزک نہیں',
    'کوئی میوزک نہ',
    'بیٹ نہیں',
    'بیٹ ہٹا',
    'گانا نہیں',
    'گانا ہٹا',
    'صرف اصل آواز',
    // Hindi
    'म्यूजिक हटा',
    'म्यूजिक नहीं',
    'म्यूजिक बंद',
    'बिना म्यूजिक',
    'गाना नहीं',
    'गाना हटा',
  ];
  const musicRegexNeg = /(?:میوزک|گانا|بیٹ|music|beat|bgm|song)\s*(?:نہ|نہیں|ہٹا|بند|ختم|مت|nahi|nai|na|hata|hatao|off|band|remove)/i.test(
    prompt
  );
  const forbidMusic = hasAny(lower, musicNegations) || musicRegexNeg;

  const forbidWhoosh =
    forbidMusic ||
    hasAny(lower, [
      'no sfx',
      'no whoosh',
      'no sound effect',
      'without sfx',
      'remove sfx',
      'sfx nahi',
      'sound effect nahi',
      'ساؤنڈ ایفیکٹ نہیں',
      'کوئی ساؤنڈ ایفیکٹ نہیں',
    ]);

  const muteOriginalAudio = hasAny(lower, [
    'mute original',
    'mute video',
    'mute clip',
    'remove original audio',
    'remove original sound',
    'no original audio',
    'no original sound',
    'no voice',
    'silent video',
    'mute audio',
    'original audio off',
    'voice hata',
    'awaz band',
    'awaz hata',
    'آواز بند',
    'اصل آواز بند',
    'اصل آواز ہٹا',
    'میوٹ کر',
    'ویڈیو میوٹ',
    'आवाज बंद',
    'म्यूट',
  ]);

  const keepOriginalAudio =
    !muteOriginalAudio &&
    hasAny(lower, [
      'keep original audio',
      'keep original sound',
      'keep voice',
      'original audio',
      'original sound',
      'original voice',
      'asal awaz',
      'apni awaz',
      'اصل آواز',
      'اپنی آواز',
      'آواز رکھ',
    ]);

  const forbidEffects = hasAny(lower, [
    'no effect',
    'no effects',
    'without effect',
    'remove effect',
    'clean edit',
    'minimal edit',
    'simple edit',
    'no shake',
    'no glitch',
    'no vhs',
    'effect nahi',
    'effect hata',
    'ایفیکٹ نہیں',
    'ایفیکٹ ہٹا',
    'کوئی ایفیکٹ نہیں',
    'کوئی ایفیکٹ نہ',
    'سادہ ایڈٹ',
  ]);

  const forbidTransitions = hasAny(lower, [
    'no transition',
    'no transitions',
    'without transition',
    'remove transition',
    'hard cut',
    'straight cut',
    'transition nahi',
    'transition hata',
    'ٹرانزیشن نہیں',
    'ٹرانزیشن ہٹا',
    'کوئی ٹرانزیشن نہیں',
    'کوئی ٹرانزیشن نہ',
  ]);

  const naturalColor = hasAny(lower, [
    'no filter',
    'no filters',
    'without filter',
    'remove filter',
    'no color grad',
    'no colour grad',
    'no color',
    'original color',
    'original colour',
    'natural color',
    'natural colour',
    'keep original color',
    'don’t change color',
    "don't change color",
    'filter hata',
    'filter nahi',
    'color nahi',
    'original rang',
    'فلٹر نہیں',
    'فلٹر ہٹا',
    'بغیر فلٹر',
    'کوئی فلٹر نہیں',
    'اصل کلر',
    'اصل رنگ',
    'قدرتی رنگ',
    'رنگ نہ بدل',
  ]);

  const forceCaptions =
    !forbidCaptions &&
    hasAny(lower, [
      'auto caption',
      'add caption',
      'with caption',
      'generate caption',
      'add subtitle',
      'with subtitle',
      'burn caption',
      'caption laga',
      'captions laga',
      'subtitle laga',
      'کیپشن لگا',
      'کیپشن شامل',
      'کیپشن بنا',
      'کیپشن آن',
      'سب ٹائٹل لگا',
      'سب ٹائٹل شامل',
    ]);

  const forceNoSilenceCut = hasAny(lower, [
    "don't cut",
    'dont cut',
    'do not cut',
    'no cut',
    'no cuts',
    'keep full',
    'full video',
    'without cutting',
    'cut na ',
    'cut nahi',
    'کٹ نہیں',
    'کٹ نہ',
    'مکمل ویڈیو',
    'پوری ویڈیو رکھ',
  ]);

  const forceAutoCutSilence =
    !forceNoSilenceCut &&
    hasAny(lower, [
      'cut silence',
      'remove silence',
      'remove pause',
      'trim pause',
      'dead air',
      'silence hata',
      'khamoshi hata',
      'khamoshi kat',
      'خاموشی ہٹا',
      'خاموشی کاٹ',
      'وقفے ہٹا',
    ]);

  // Aspect ratio detection
  let forceRatio: RatioValue | null = null;
  if (lower.includes('9:16') || hasWordAny(lower, ['reel', 'reels', 'tiktok', 'shorts', 'ٹک ٹاک', 'ریل'])) {
    forceRatio = '9:16';
  } else if (lower.includes('16:9') || hasWordAny(lower, ['youtube', 'landscape', 'widescreen', 'یوٹیوب'])) {
    forceRatio = '16:9';
  } else if (lower.includes('4:5')) {
    forceRatio = '4:5';
  } else if (lower.includes('1:1') || hasWordAny(lower, ['square', 'مربع'])) {
    forceRatio = '1:1';
  } else if (lower.includes('3:4')) {
    forceRatio = '3:4';
  } else if (lower.includes('21:9')) {
    forceRatio = '21:9';
  }

  // Explicit speed detection (numeric like 0.6x / 1.5x or keywords)
  let forceSpeed: number | null = null;
  const speedMatch = lower.match(/\b(0\.\d{1,2}|[12](?:\.\d{1,2})?)\s*x\b/);
  if (speedMatch) {
    const parsed = parseFloat(speedMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 0.45 && parsed <= 2.5) {
      forceSpeed = Number(Math.max(0.5, Math.min(2.5, parsed)).toFixed(2));
    }
  } else if (hasAny(lower, ['normal speed', 'regular speed', 'نارمل سپیڈ', 'اصل سپیڈ'])) {
    forceSpeed = 1;
  } else if (
    !hasAny(lower, ['no slow', 'not slow', 'سلو نہیں']) &&
    hasAny(lower, ['slow mo', 'slow-mo', 'slow motion', 'slowmo', 'سلو موشن', 'آہستہ'])
  ) {
    forceSpeed = 0.65;
  } else if (
    !hasAny(lower, ['not fast', 'no fast', 'تیز نہیں']) &&
    hasAny(lower, ['speed up', 'fast motion', 'hyperlapse', 'timelapse', 'تیز رفتار', 'فاسٹ موشن'])
  ) {
    forceSpeed = 1.4;
  }

  // Explicit color preset
  let forcePreset: string | null = null;
  if (naturalColor) {
    forcePreset = 'original';
  } else if (hasAny(lower, ['black and white', 'b&w', 'noir', 'monochrome', 'بلیک اینڈ وائٹ', 'سیاہ و سفید'])) {
    forcePreset = 'noir';
  } else if (hasAny(lower, ['teal and orange', 'teal orange', 'teal-orange', 'hollywood', 'blockbuster'])) {
    forcePreset = 'teal-orange';
  } else if (hasAny(lower, ['golden', 'sunset', 'warm tone', 'warm color', 'سنہری', 'گرم رنگ'])) {
    forcePreset = 'golden';
  } else if (hasAny(lower, ['cool tone', 'cold', 'icy', 'blue tone', 'ٹھنڈے رنگ'])) {
    forcePreset = 'cool';
  } else if (hasAny(lower, ['vintage', 'retro', 'kodak', 'old film', 'ونٹیج', 'پرانا'])) {
    forcePreset = 'kodak';
  } else if (hasAny(lower, ['fuji', 'soft film'])) {
    forcePreset = 'fuji';
  } else if (hasAny(lower, ['cyber', 'neon', 'phonk', 'نیون'])) {
    forcePreset = 'cyber';
  } else if (hasAny(lower, ['moody', 'dark tone', 'ڈارک', 'موڈی'])) {
    forcePreset = 'moody';
  } else if (hasAny(lower, ['vivid', 'vibrant', 'punchy color', 'رنگین'])) {
    forcePreset = 'vivid';
  } else if (hasAny(lower, ['4k', 'hd', 'crisp', 'ultra sharp', 'کوالٹی', 'انہانس', 'enhance'])) {
    forcePreset = 'crisp';
  }

  const forceCinemaBars =
    !forbidEffects && hasAny(lower, ['cinema bar', 'letterbox', 'black bar', 'سنیما بار', 'مووی بار']);
  const forceGrain =
    !forbidEffects && hasAny(lower, ['film grain', 'add grain', 'grain', 'گرین']);
  const forceEnhance =
    !naturalColor && hasAny(lower, ['enhance', '4k', 'hd', 'sharp', 'clarity', 'denoise', 'صاف', 'انہانس', 'کوالٹی']);
  const forceFlipH = hasAny(lower, ['flip horizontal', 'mirror', 'پلٹیں', 'مرر']);

  const hardRules: string[] = [];
  if (forbidCaptions) {
    hardRules.push('FORBIDDEN: Captions/subtitles -> MUST set generateAutoCaptions: false AND textOverlays: [].');
  }
  if (forbidText) {
    hardRules.push('FORBIDDEN: On-screen text/titles/overlays -> MUST return textOverlays: [].');
  }
  if (forbidMusic) {
    hardRules.push('FORBIDDEN: Background music/beats -> MUST set suggestedBeat: "none" AND beatVolume: 0 AND addWhooshOnCuts: false.');
  }
  if (forbidWhoosh && !forbidMusic) {
    hardRules.push('FORBIDDEN: Whoosh/SFX -> MUST set addWhooshOnCuts: false.');
  }
  if (muteOriginalAudio) {
    hardRules.push('MANDATORY: Mute original video audio -> MUST set muted: true on EVERY clipEdit.');
  }
  if (keepOriginalAudio) {
    hardRules.push('MANDATORY: Keep original video audio audible -> MUST set muted: false on EVERY clipEdit.');
  }
  if (forbidEffects) {
    hardRules.push('FORBIDDEN: Video effects -> MUST set effect: "none" AND effectIntensity: 0 on EVERY clipEdit.');
  }
  if (forbidTransitions) {
    hardRules.push('FORBIDDEN: Transitions -> MUST set transitionIn: "none" AND transitionDuration: 0 on EVERY clipEdit.');
  }
  if (naturalColor) {
    hardRules.push('FORBIDDEN: Color filters/grades -> MUST set preset: "original" and all color/enhance sliders to 0.');
  } else if (forcePreset) {
    hardRules.push(`MANDATORY: Color grade preset MUST be "${forcePreset}".`);
  }
  if (forceSpeed !== null) {
    hardRules.push(`MANDATORY: Clip playback speed MUST be ${forceSpeed}x.`);
  }
  if (forceRatio !== null) {
    hardRules.push(`MANDATORY: Aspect ratio MUST be "${forceRatio}".`);
  }
  if (forceCaptions) {
    hardRules.push('MANDATORY: Enable synced speech captions -> MUST set generateAutoCaptions: true.');
  }
  if (forceAutoCutSilence) {
    hardRules.push('MANDATORY: Remove silences/pauses -> MUST set autoCutSilence: true.');
  }
  if (forceNoSilenceCut) {
    hardRules.push('FORBIDDEN: Silence cutting / trimming -> MUST set autoCutSilence: false.');
  }
  if (forceCinemaBars) {
    hardRules.push('MANDATORY: Add cinematic letterbox bars -> set effect: "cinema-bars".');
  }
  if (forceEnhance) {
    hardRules.push('MANDATORY: Apply HD enhancement -> set enhance >= 45, sharpness >= 28, hdClarity >= 22.');
  }
  if (forceFlipH) {
    hardRules.push('MANDATORY: Mirror/flip horizontally -> set flipH: true.');
  }

  return {
    isUrdu,
    forbidCaptions,
    forbidText,
    forbidMusic,
    forbidWhoosh,
    forbidEffects,
    forbidTransitions,
    naturalColor,
    muteOriginalAudio,
    keepOriginalAudio,
    forceCaptions,
    forceAutoCutSilence,
    forceNoSilenceCut,
    forceRatio,
    forceSpeed,
    forcePreset,
    forceCinemaBars,
    forceGrain,
    forceEnhance,
    forceFlipH,
    hardRules,
  };
}

export function buildConstraintInstructionBlock(c: ParsedPromptConstraints): string {
  if (c.hardRules.length === 0) return '';
  return [
    'HARD USER CONSTRAINTS (ABSOLUTE PRIORITY — NEVER VIOLATE EVEN IF STYLE TEMPLATE SUGGESTS OTHERWISE):',
    ...c.hardRules.map((r) => `- ${r}`),
  ].join('\n');
}

/**
 * Deterministic post-processor that guarantees every explicit positive and
 * negative instruction is strictly enforced on the final edit plan.
 */
export function enforceConstraintsOnPlan<T extends Record<string, unknown>>(
  rawPlan: T,
  c: ParsedPromptConstraints
): T & { appliedRules: string[] } {
  const plan: Record<string, unknown> = { ...rawPlan };
  const appliedRules: string[] = [];

  if (c.forceRatio) {
    plan.aspectRatio = c.forceRatio;
    appliedRules.push(`Ratio: ${c.forceRatio}`);
  }

  if (c.forbidCaptions) {
    plan.generateAutoCaptions = false;
    appliedRules.push(c.isUrdu ? 'کیپشن: بند' : 'Captions: OFF');
  } else if (c.forceCaptions) {
    plan.generateAutoCaptions = true;
    appliedRules.push(c.isUrdu ? 'کیپشن: آن' : 'Captions: ON');
  }

  if (c.forbidText || c.forbidCaptions) {
    plan.textOverlays = [];
    if (!c.forbidCaptions) {
      appliedRules.push(c.isUrdu ? 'ٹیکسٹ: ہٹا دیا گیا' : 'Text: Removed');
    }
  }

  if (c.forbidMusic) {
    plan.suggestedBeat = 'none';
    plan.beatVolume = 0;
    plan.addWhooshOnCuts = false;
    appliedRules.push(c.isUrdu ? 'میوزک: بند' : 'Music: OFF');
  } else if (c.forbidWhoosh) {
    plan.addWhooshOnCuts = false;
    appliedRules.push(c.isUrdu ? 'SFX: بند' : 'SFX: OFF');
  }

  if (c.forceNoSilenceCut) {
    plan.autoCutSilence = false;
    appliedRules.push(c.isUrdu ? 'کٹنگ: مکمل ویڈیو' : 'Silence Cut: OFF');
  } else if (c.forceAutoCutSilence) {
    plan.autoCutSilence = true;
    appliedRules.push(c.isUrdu ? 'خاموشی کٹ: آن' : 'Silence Cut: ON');
  }

  if (Array.isArray(plan.clipEdits)) {
    plan.clipEdits = plan.clipEdits.map((raw) => {
      const ed: Record<string, unknown> =
        raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {};

      if (c.forceSpeed !== null) {
        const oldSpeed = Math.max(0.25, Number(ed.speed) || 1);
        const oldDur = Math.max(0.6, Number(ed.duration) || 3);
        const srcCovered = oldDur * oldSpeed;
        ed.speed = c.forceSpeed;
        ed.duration = Number(Math.max(0.6, srcCovered / c.forceSpeed).toFixed(2));
        if (c.forceSpeed === 1) ed.speedCurve = 'normal';
        else if (c.forceSpeed < 0.85) ed.speedCurve = 'hero';
      }

      if (c.muteOriginalAudio) {
        ed.muted = true;
      } else if (c.keepOriginalAudio) {
        ed.muted = false;
      }

      if (c.forbidEffects) {
        ed.effect = 'none';
        ed.effectIntensity = 0;
      } else if (c.forceCinemaBars) {
        ed.effect = 'cinema-bars';
        ed.effectIntensity = 72;
      } else if (c.forceGrain && (!ed.effect || ed.effect === 'none')) {
        ed.effect = 'grain';
        ed.effectIntensity = 28;
      }

      if (c.forbidTransitions) {
        ed.transitionIn = 'none';
        ed.transitionDuration = 0;
      }

      if (c.naturalColor) {
        ed.preset = 'original';
        ed.intensity = 100;
        ed.exposure = 0;
        ed.brightness = 0;
        ed.contrast = 0;
        ed.highlights = 0;
        ed.shadows = 0;
        ed.whites = 0;
        ed.blacks = 0;
        ed.saturation = 0;
        ed.vibrance = 0;
        ed.temperature = 0;
        ed.tint = 0;
        ed.fade = 0;
        ed.vignette = 0;
        ed.grain = 0;
        ed.liftR = 0;
        ed.liftG = 0;
        ed.liftB = 0;
        ed.gammaR = 0;
        ed.gammaG = 0;
        ed.gammaB = 0;
        ed.gainR = 0;
        ed.gainG = 0;
        ed.gainB = 0;
        ed.enhance = 0;
        ed.sharpness = 0;
        ed.hdClarity = 0;
        ed.denoise = 0;
      } else {
        if (c.forcePreset) {
          ed.preset = c.forcePreset;
          if (c.forcePreset === 'noir') {
            ed.saturation = -100;
          }
        }
        if (c.forceEnhance) {
          ed.enhance = Math.max(48, Number(ed.enhance) || 0);
          ed.sharpness = Math.max(30, Number(ed.sharpness) || 0);
          ed.hdClarity = Math.max(24, Number(ed.hdClarity) || 0);
        }
      }

      if (c.forceFlipH) {
        ed.flipH = true;
      }

      return ed;
    });
  }

  if (c.forceSpeed !== null) {
    appliedRules.push(c.isUrdu ? `سپیڈ: ${c.forceSpeed}x` : `Speed: ${c.forceSpeed}x`);
  }
  if (c.naturalColor) {
    appliedRules.push(c.isUrdu ? 'رنگ: اصل/بغیر فلٹر' : 'Color: Original');
  } else if (c.forcePreset) {
    appliedRules.push(c.isUrdu ? `کلر: ${c.forcePreset}` : `Color: ${c.forcePreset}`);
  }
  if (c.muteOriginalAudio) {
    appliedRules.push(c.isUrdu ? 'اصل آواز: بند' : 'Original Audio: Muted');
  } else if (c.keepOriginalAudio) {
    appliedRules.push(c.isUrdu ? 'اصل آواز: برقرار' : 'Original Audio: Kept');
  }
  if (c.forbidEffects) {
    appliedRules.push(c.isUrdu ? 'ایفیکٹس: بند' : 'FX: OFF');
  }
  if (c.forbidTransitions) {
    appliedRules.push(c.isUrdu ? 'ٹرانزیشن: بند' : 'Transitions: OFF');
  }

  plan.appliedRules = appliedRules;
  return plan as T & { appliedRules: string[] };
}
