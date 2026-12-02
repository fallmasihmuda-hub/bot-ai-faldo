
import express from 'express';
import 'dotenv/config';
import { loadMemory, saveMemory } from './memory.js';

const app = express();
app.use(express.json());
app.use(express.static('public'));

const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN;

// Ingatan percakapan terpisah untuk setiap sesi
const sessions = new Map();

function getSession(sessionId) {
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, {
      history: [],
      lastTopic: "",
      examMode: false,
      examSubjects: [],
      selectedSubject: "",
      grammarStep: 0,
      lastEmotion: "neutral",
      emotionTurnsRemaining: 0
    });
  }
  return sessions.get(sessionId);
}

function getPreviousUserMessage(history) {
  const userMessages = history.filter(item => item.role === "user");
  return userMessages.length > 1
    ? userMessages[userMessages.length - 2].text
    : "";
}

function getRecentUserMessages(history, limit = 5) {
  return history
    .filter(item => item.role === "user")
    .slice(-limit, -1)
    .map(item => item.text)
    .join(" ");
}

function detectQuestion(text) {
  return /\?/.test(text) ||
    /^(apa|siapa|kapan|dimana|di mana|kemana|ke mana|mengapa|kenapa|bagaimana|gimana|berapa|apakah|bisakah|bolehkah)\b/i.test(text);
}

function detectEmotion(text) {
  const value = text.toLowerCase();

  if (/\b(sedih|menangis|nangis|kehilangan semangat|patah hati|terpuruk)\b/.test(value)) {
    return "sad";
  }

  if (/\b(marah|kesal|jengkel|emosi|muak|dongkol)\b/.test(value)) {
    return "angry";
  }

  if (/\b(takut|cemas|khawatir|waswas|deg-degan|gugup)\b/.test(value)) {
    return "afraid";
  }

  if (/\b(kecewa|menyesal|tidak puas|gagal|dikhianati)\b/.test(value)) {
    return "disappointed";
  }

  if (/\b(senang|bahagia|gembira|ceria|bersyukur|bangga)\b/.test(value)) {
    return "happy";
  }

  return "neutral";
}

function detectEmotionRecovery(text) {
  const value = text.toLowerCase();

  return /\b(sudah|udah|sekarang|kini|mulai)\s+(tidak|tak|gak|ga|nggak|enggak)\s+(sedih|marah|takut|cemas|khawatir|kecewa)\b/i.test(value) ||
    /\b(tidak|tak|gak|ga|nggak|enggak)\s+(sedih|marah|takut|cemas|khawatir|kecewa)\s+lagi\b/i.test(value) ||
    /\b(lebih tenang|sudah tenang|udah tenang|merasa lebih baik|sudah membaik|mulai membaik|mulai ikhlas)\b/i.test(value);
}

function detectIntent(text) {
  if (detectQuestion(text)) return "question";

  if (/\b(tolong|bantu|bisa bantu|minta bantuan|ajarin|ajari|buatkan|tuliskan|carikan|jelaskan)\b/i.test(text)) {
    return "help";
  }

  if (/\b(aku|saya|gue|gw)\s+(tadi|barusan|baru saja|mau cerita|ingin cerita|punya cerita|mengalami kejadian)\b/i.test(text)) {
    return "story";
  }

  if (/\b(gabut|bosan|bosen|ngobrol|lagi ngapain|ngapain|temani ngobrol)\b/i.test(text)) {
    return "casual";
  }

  return "other";
}
function extractMemoryFact(message) {
  const match = message.match(/^(?:tolong\s+)?(?:ingat|simpan)(?:\s+bahwa)?\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function findMemoryFact(message, facts) {
  const stopWords = new Set([
    'siapa', 'apa', 'yang', 'sedang', 'aku',
    'kamu', 'tentang', 'dari', 'dan', 'adalah',
    'itu', 'ini', 'tolong', 'punya', 'bernama'
  ]);

  function normalizeWords(text) {
    return text.toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter(word => word && !stopWords.has(word))
      .map(word => word.length > 4 && word.endsWith('ku')
        ? word.slice(0, -2)
        : word)
      .filter(word => word.length > 2);
  }

  const words = normalizeWords(message);
  if (!words.length) return null;

  let bestFact = null;
  let bestScore = 0;

  for (const fact of facts) {
    const factWords = normalizeWords(fact);
    const score = words.filter(word => factWords.includes(word)).length;

    if (score > bestScore) {
      bestScore = score;
      bestFact = fact;
    }
  }

  return bestScore >= Math.min(2, words.length) ? bestFact : null;
}

function randomReply(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function faldoReply(message, sessionId) {
  const session = getSession(sessionId);
  const history = session.history;
  let { lastTopic, examMode, examSubjects, selectedSubject, grammarStep } = session;
  let { lastEmotion, emotionTurnsRemaining } = session;
  const text = message.toLowerCase().trim();
  const emotionRecovery = detectEmotionRecovery(text);
  const detectedEmotion = detectEmotion(text);
  const emotion = emotionRecovery ? "neutral" : detectedEmotion;

  if (emotionRecovery) {
    lastEmotion = "neutral";
    emotionTurnsRemaining = 0;
  } else if (emotion !== "neutral") {
    lastEmotion = emotion;
    emotionTurnsRemaining = 3;
  } else if (emotionTurnsRemaining > 0) {
    emotionTurnsRemaining--;
    if (emotionTurnsRemaining === 0) {
      lastEmotion = "neutral";
    }
  }

  if (!text) return 'Ketik sesuatu dulu dong bro! 😁';

  history.push({ role: 'user', text });
  if (history.length > 12) history.shift();
  const previousUserMessage = getPreviousUserMessage(history);

  let reply;

  // Respons pemulihan emosi
  if (emotionRecovery) {
    lastTopic = 'pulih';
    reply = randomReply([
      'Wah, aku ikut senang kamu mulai merasa lebih baik bro. Semoga ketenangan ini terus terjaga! ❤️',
      'Alhamdulillah bro, pelan-pelan semuanya membaik. Tetap jaga dirimu ya!',
      'Senang mendengarnya! Semoga hubunganmu dengan sahabatmu juga membaik.',
      'Bagus bro! Setiap orang butuh waktu untuk memulihkan perasaan.'
    ]);
  }

  // Penolakan atau tidak punya cerita
  else if (/^(gak|ga|nggak|enggak|tidak)\s*(ada)?\s*(cerita)?[.! ]*$/i.test(text) ||
      text.includes('ga ada cerita') ||
      text.includes('nggak ada cerita') ||
      text.includes('tidak ada cerita')) {
    lastTopic = 'santai';
    reply = randomReply([
      'Wkwkwk nggak apa-apa bro. Kadang ngobrol tanpa topik juga asyik. 😁',
      'Santai aja bro, nggak harus punya cerita setiap hari. Aku temenin di sini.',
      'Hehehe, ya sudah kita ngobrol random aja. Lagi pengin bahas apa?',
      'Tenang bro, aku nggak maksa kamu cerita. Kita santai aja.',
      'Wkwk sama, kadang memang hari-hari terasa biasa aja. 😆'
    ]);
  }

  // Sapaan
  else if (/^(halo|hai|haii|hello|helo|assalamualaikum|p)(\s+faldo)?[.! ]*$/i.test(text)) {
    lastTopic = 'sapaan';
    reply = randomReply([
      'Halo brooo! 👋 Gimana kabarmu hari ini?',
      'Hai teman! Faldo hadir nih. Ada cerita menarik?',
      'Assalamualaikum bro! Semoga harimu menyenangkan.',
      'Wih, akhirnya datang juga! Mau ngobrol apa hari ini?',
      'Halo! Lagi santai atau lagi sibuk nih?'
    ]);
  }

  // Tanya kabar
  else if (text.includes('apa kabar') || text.includes('gimana kabar')) {
    lastTopic = 'kabar';
    reply = randomReply([
      'Alhamdulillah baik bro! Kamu sendiri gimana?',
      'Aku siap nemenin kamu ngobrol. Kabar kamu bagaimana?',
      'Baik dong! Semoga kamu juga sehat dan bahagia.',
      'Faldo selalu siap diajak ngobrol. Kamu lagi ngapain?'
    ]);
  }

  // Respons emosi marah, takut, dan kecewa
  else if (
    ['angry', 'afraid', 'disappointed'].includes(emotion) &&
    detectIntent(text) !== 'story'
  ) {
    if (emotion === 'angry') {
      lastTopic = 'marah';
      reply = randomReply([
        'Wah, sepertinya ada sesuatu yang membuatmu kesal ya bro. Mau cerita?',
        'Aku paham kamu sedang marah. Coba ceritakan apa yang terjadi.',
        'Tarik napas dulu bro. Aku siap mendengarkan ceritamu.'
      ]);
    } else if (emotion === 'afraid') {
      lastTopic = 'takut';
      reply = randomReply([
        'Kedengarannya kamu sedang merasa khawatir ya bro. Apa yang membuatmu takut?',
        'Tenang bro, coba ceritakan apa yang sedang kamu cemaskan.',
        'Nggak apa-apa merasa takut. Kita coba pikirkan pelan-pelan.'
      ]);
    } else {
      lastTopic = 'kecewa';
      reply = randomReply([
        'Aduh bro, pasti nggak enak rasanya ketika sesuatu tidak sesuai harapan.',
        'Aku ikut prihatin. Mau cerita apa yang membuatmu kecewa?',
        'Jangan terlalu menyalahkan diri sendiri ya bro. Apa yang sebenarnya terjadi?'
      ]);
    }
  }

  // Sedih dan masalah
  else if (!emotionRecovery && /sedih|galau|kecewa|kesepian|patah hati|nangis|menangis/.test(text) && detectIntent(text) !== 'story') {
    lastTopic = 'sedih';
    reply = randomReply([
      'Aduh bro, semoga keadaanmu segera membaik. Mau cerita apa yang terjadi?',
      'Nggak apa-apa kalau kamu sedang sedih. Aku siap mendengarkan.',
      'Jangan terlalu keras sama diri sendiri ya bro. Pelan-pelan saja.',
      'Kadang kita cuma butuh didengarkan. Cerita aja kalau kamu nyaman.'
    ]);
  }

  // Senang
  else if (/senang|bahagia|gembira|seru banget|menyenangkan/.test(text)) {
    lastTopic = 'senang';
    reply = randomReply([
      'Wahhh ikut senang dengarnya! 😁 Ada kabar baik apa?',
      'Asyik bro! Semoga kebahagiaan itu terus datang.',
      'Wkwk energi positif nih! Ceritain dong!',
      'Senang dengarnya. Semoga harimu makin menyenangkan!'
    ]);
  }

  // Capek
  else if (/capek|lelah|cape|kecapean|pusing/.test(text)) {
    lastTopic = 'capek';
    reply = randomReply([
      'Istirahat dulu bro. Jangan terlalu memaksakan diri.',
      'Wah, pasti melelahkan ya. Hari ini banyak kegiatan?',
      'Jangan lupa jaga kesehatan. Kamu juga butuh waktu buat istirahat.',
      'Semangat bro! Satu per satu saja, nggak perlu semuanya sekaligus.'
    ]);
  }

  // Tidak tahu
  else if (/^(gak tahu|ga tahu|nggak tahu|enggak tahu|entahlah|bingung)$/i.test(text)) {
    lastTopic = 'bingung';
    reply = randomReply([
      'Nggak apa-apa bro. Kita pikirkan pelan-pelan.',
      'Hehe, kadang memang bingung mau ngomong apa.',
      'Mau aku kasih topik obrolan random?',
      'Santai aja, nggak perlu buru-buru menemukan jawaban.'
    ]);
  }

  // Lanjutan cerita
  else if (/^(karena|soalnya|terus|habis itu|lalu|kemudian)\b/.test(text) && !/^(terus|lalu|kemudian|habis itu|setelah itu)\s+(bagaimana|gimana|apa)\b/i.test(text) && !/(guru|ustaz|ustadz|sekolah|kelas|pelajaran|pesantren|pondok|santri|asrama)/i.test(getRecentUserMessages(history))) {
    reply = randomReply([
      'Ohh begitu ceritanya bro. Terus bagaimana setelah itu?',
      'Aku mulai paham. Lanjutkan dong, aku dengerin.',
      'Wah, ternyata ada lanjutannya. Terus apa yang terjadi?',
      'Oalah, jadi itu alasannya. Ceritain lagi kalau masih ada.'
    ]);
  }

  // Context Follow-up: ingatan emosi
  else if (
    lastEmotion !== "neutral" &&
    /(teman|sahabat|persahabatan|kawan|keluarga|kakak|adik|ayah|ibu|bapak|orang tua|saudara|bertengkar|berantem)/i.test(text)
  ) {
    const emotionalReplies = {
      sad: "Ohh, kamu sedang sedih karena masalah dengan orang terdekatmu ya bro? Pasti berat rasanya. Mau cerita apa yang terjadi?",
      angry: "Ohh, sepertinya masalah dengan orang terdekatmu masih membuatmu kesal ya bro. Mau cerita apa yang terjadi?",
      afraid: "Ohh, kamu merasa khawatir karena masalah dengan orang terdekatmu ya bro? Tenang, ceritakan saja pelan-pelan.",
      disappointed: "Ohh, kamu merasa kecewa karena masalah dengan orang terdekatmu ya bro? Aku siap mendengarkan.",
      happy: "Wah, sepertinya ada cerita tentang orang terdekatmu nih bro. Apa yang membuatmu senang?"
    };

    reply = emotionalReplies[lastEmotion] || "Aku siap mendengarkan ceritamu bro. Apa yang terjadi?";
  }

  // Context Follow-up: cerita tentang teman dan keluarga
  else if (
    /(teman|sahabat|persahabatan|kawan|keluarga|kakak|adik|ayah|ibu|bapak|orang tua|saudara|abang|nenek|kakek)/i.test(getRecentUserMessages(history)) &&
    /(dia|mereka|marah|kesal|kecewa|mengejek|ejek|bertengkar|berantem)/i.test(text)
  ) {
    const familyContext = /(keluarga|kakak|adik|ayah|ibu|bapak|orang tua|saudara|abang|nenek|kakek)/i.test(getRecentUserMessages(history));

    if (/(memilih diam|diam saja|tidak mau bertengkar|nggak mau bertengkar|tidak ingin bertengkar)/i.test(text)) {
      reply = "Menurutku memilih diam agar tidak terjadi pertengkaran lagi bisa menjadi keputusan yang bijak, bro. Tapi jangan pendam perasaanmu sendiri. Setelah itu, bagaimana hubungan kalian?";
    } else if (/(mengejek|ejek|menghina|mengolok)/i.test(text)) {
      reply = familyContext
        ? "Ohh, jadi kamu kesal karena anggota keluargamu mengejekmu ya bro. Pasti nggak enak rasanya. Apa yang dia katakan?"
        : "Ohh, jadi kamu marah karena temanmu mengejekmu ya bro. Pasti nggak enak rasanya. Dia mengejek tentang apa?";
    } else {
      reply = familyContext
        ? "Ohh, ini masih tentang cerita keluargamu tadi ya bro. Aku dengerin. Apa yang terjadi selanjutnya?"
        : "Ohh, ini masih tentang cerita temanmu tadi ya bro. Aku dengerin. Apa yang terjadi selanjutnya?";
    }
  }

  // Context Follow-up: cerita sekolah dan pondok
  else if (
    /(guru|ustaz|ustadz|sekolah|kelas|pelajaran|pesantren|pondok|santri|asrama)/i.test(getRecentUserMessages(history)) &&
    /(dia|mereka|marah|kesal|kecewa|menegur|dimarahi|terlambat|hukuman|tugas|ujian|belajar)/i.test(text)
  ) {
    const pondokContext = /(pondok|pesantren|santri|asrama|ustaz|ustadz)/i.test(getRecentUserMessages(history));

    if (/(dimarahi|menegur|marah)/i.test(text)) {
      reply = pondokContext
        ? "Ohh, jadi kamu mendapat teguran di pondok ya bro. Memangnya apa yang terjadi?"
        : "Ohh, jadi kamu mendapat teguran dari guru ya bro. Memangnya apa yang terjadi?";
    } else if (/(terlambat|telat)/i.test(text)) {
      reply = "Wah, jadi masalahnya karena terlambat ya bro. Apa alasanmu sampai terlambat?";
    } else {
      reply = pondokContext
        ? "Ohh, ini masih tentang cerita pondokmu tadi ya bro. Aku dengerin. Apa yang terjadi selanjutnya?"
        : "Ohh, ini masih tentang cerita sekolahmu tadi ya bro. Aku dengerin. Apa yang terjadi selanjutnya?";
    }
  }

  // Cinta
  else if (/cinta|sayang|pacar|gebetan|crush|jatuh hati|putus cinta/.test(text)) {
    lastTopic = 'cinta';
    reply = randomReply([
      'Waduh, topik cinta nih! Lagi ada seseorang yang kamu suka? ❤️',
      'Cinta memang menarik, bro. Ada cerita apa?',
      'Hehehe, lagi kasmaran atau lagi galau nih?',
      'Hubungan yang sehat perlu kejujuran dan saling menghargai.'
    ]);
  }

  // Persahabatan
  else if (/teman|sahabat|persahabatan|kawan/.test(text)) {
    lastTopic = 'teman';
    reply = randomReply([
      'Teman yang baik itu saling mendukung, bro.',
      'Punya sahabat yang bisa dipercaya memang berharga.',
      'Ada cerita tentang temanmu?',
      'Persahabatan juga perlu saling menghargai.'
    ]);
  }
    // Persiapan ujian dan pengenalan pelajaran
    else if (/ujian|ulangan/.test(text)) {
      lastTopic = "ujian";
      examMode = true;
      examSubjects = [];
      selectedSubject = "";
      if (/bahasa inggris|inggris/.test(text)) examSubjects.push("Bahasa Inggris");
      if (/matematika|mtk/.test(text)) examSubjects.push("Matematika");
      reply = examSubjects.length
        ? `Siap bro! Kita persiapkan ${examSubjects.join(" dan ")}. Mau mulai dari pelajaran yang mana? 😁`
        : "Siap bro! Pelajaran apa saja yang akan diujikan?";
    }
    // Memilih pelajaran ujian
    else if (examMode && /bahasa inggris|inggris|matematika|mtk/.test(text)) {
      if (/bahasa inggris|inggris/.test(text)) selectedSubject = "Bahasa Inggris";
      else selectedSubject = "Matematika";
      if (!examSubjects.includes(selectedSubject)) examSubjects.push(selectedSubject);
      lastTopic = "ujian";
      reply = selectedSubject === "Bahasa Inggris"
        ? "Asyik, Bahasa Inggris dulu ya bro! 😁 Kamu mau bahas grammar, vocabulary, reading, atau latihan soal? Atau ada materi yang ingin kamu tanyakan?"
        : "Siap, Matematika dulu ya bro! 😁 Kamu mau belajar materi apa? Misalnya aljabar, pecahan, geometri, atau ada soal yang ingin kamu tanyakan?";
    }
  // Materi lanjutan Grammar
  else if (/(kenapa|mengapa)/.test(text) && /(she|he|it)/.test(text) && /(studies|study|verb|kata kerja|memakai)/.test(text)) {
    lastTopic = "grammar";
    reply = "Pertanyaan bagus bro! 😁 Dalam Simple Present Tense, kata kerja setelah He, She, atau It biasanya mendapat tambahan -s atau -es. Contohnya: I study English, tetapi She studies English. Kenapa studies? Karena study berakhiran huruf konsonan + y, sehingga y berubah menjadi ies. Contoh lain: watch menjadi watches. Semangat belajar bro!";
  }
  else if (/(bedanya|perbedaan)/.test(text) && /(subject|object)/.test(text)) {
    lastTopic = "grammar";
    reply = "Gampang bro! 😁 Subject adalah pelaku dalam kalimat, sedangkan Object adalah orang atau benda yang menerima tindakan. Contoh: I eat rice. I = Subject (saya), eat = Verb (makan), rice = Object (nasi). Jadi, Subject melakukan tindakan dan Object menerima tindakan tersebut.";
  }
  else if (/(contoh|berikan)/.test(text) && /(simple present|kalimat positif)/.test(text)) {
    lastTopic = "grammar";
    reply = "Siap bro! 😁 Ini 5 contoh kalimat Simple Present Tense:\n1. I drink water. = Saya minum air.\n2. She reads a book. = Dia membaca buku.\n3. They play football. = Mereka bermain sepak bola.\n4. He goes to school. = Dia pergi ke sekolah.\n5. We study English. = Kami belajar Bahasa Inggris.\nIngat, He, She, dan It biasanya memakai kata kerja dengan tambahan -s atau -es.";
  }
  else if (/(negatif|negative)/.test(text) && /(simple present|kalimat|contoh)/.test(text)) {
    lastTopic = "grammar";
    reply = "Yuk bro! 😁 Untuk kalimat negatif Simple Present Tense, gunakan do not (don't) atau does not (doesn't). I, You, We, They memakai don't + Verb 1. He, She, It memakai doesn't + Verb 1. Contoh: I don't play football. = Saya tidak bermain sepak bola. She doesn't play football. = Dia tidak bermain sepak bola. Perhatikan: setelah doesn't, kata kerja kembali ke bentuk dasar, yaitu play, bukan plays.";
  }

  // Penjelasan istilah Grammar
  else if (/(subject|verb)/.test(text) && /(apa|jelaskan|maksud|arti|pengertian|contoh)/.test(text)) {
    lastTopic = "grammar";
    selectedSubject = "Bahasa Inggris";
    reply = "Tentu bro! 😁 Subject adalah orang atau benda yang melakukan tindakan dalam kalimat. Verb adalah kata kerja yang menunjukkan tindakan atau keadaan. Contoh: I study English. Subject = I (saya), Verb = study (belajar), dan Object = English (Bahasa Inggris). Jadi, Subject menjawab siapa yang melakukan, sedangkan Verb menjawab melakukan apa. Semoga jelas ya bro!";
  }

  // Guru Grammar Bahasa Inggris
  else if (/grammar|tata bahasa/.test(text)) {
    lastTopic = "grammar";
    selectedSubject = "Bahasa Inggris";
    grammarStep = 1;
    reply = "Siap bro! 😁 Kita belajar Grammar dari dasar.\n\n1. Subject = orang atau benda yang melakukan sesuatu. Contoh: I (saya), You (kamu), She (dia perempuan).\n\n2. Verb = kata kerja. Contoh: eat (makan), study (belajar), play (bermain).\n\n3. Contoh kalimat sederhana:\n- I eat rice. = Saya makan nasi.\n- She studies English. = Dia belajar Bahasa Inggris.\n- They play football. = Mereka bermain sepak bola.\n\nRumus dasar kalimat positif Simple Present Tense:\nSubject + Verb 1 + Object.\n\nCatatan: He, She, dan It biasanya memakai tambahan -s atau -es pada kata kerja.\n\nSekarang latihan yuk bro! 😁 Terjemahkan: I study English every day. Menurutmu artinya apa?";
  }

  // Pemeriksa jawaban Grammar tahap 1
  else if (lastTopic === "grammar" && grammarStep === 1 && /saya|aku|belajar|inggris|english|hari/.test(text)) {
    if (/saya|aku/.test(text) && /belajar/.test(text) && /inggris|english/.test(text) && /setiap hari|tiap hari/.test(text)) {
      grammarStep = 2;
      reply = "Betul banget bro! 🎉 Artinya: Saya belajar Bahasa Inggris setiap hari. 😁\n\nSekarang soal kedua: Terjemahkan kalimat She plays football every day.";
    } else {
      reply = "Belum tepat bro! 😁 Petunjuknya: I = saya, study = belajar, English = Bahasa Inggris, every day = setiap hari. Coba lagi ya!";
    }
  }

  // Pemeriksa jawaban Grammar tahap 2
  else if (lastTopic === "grammar" && grammarStep === 2 && /dia|she|bermain|main|sepak bola|football|setiap hari|tiap hari|every day|everyday/.test(text)) {
    if ((/dia/.test(text) && /bermain|main/.test(text) && /sepak bola/.test(text) && /setiap hari|tiap hari/.test(text)) || (/she/.test(text) && /plays|play/.test(text) && /football/.test(text) && /every day|everyday/.test(text))) {
      grammarStep = 0;
      reply = "Wih, benar banget bro! 🎉🔥 Kamu berhasil menyelesaikan dua latihan Grammar pertama! Terus semangat belajar Bahasa Inggris ya!";
    } else {
      reply = "Belum tepat bro! 😁 Petunjuknya: She = dia perempuan, plays = bermain, football = sepak bola, every day = setiap hari. Coba lagi ya!";
    }
  }

  // Pondok dan sekolah
  else if (/pondok|pesantren|sekolah|santri|ustaz|ustadz|pelajaran/.test(text) && detectIntent(text) !== 'story') {
    lastTopic = 'belajar';
    reply = randomReply([
      'Semangat menuntut ilmunya bro! Lagi belajar apa?',
      'Belajar memang butuh kesabaran. Sedikit demi sedikit pasti bisa.',
      'Bagaimana kegiatanmu di pondok hari ini?',
      'Ada pelajaran yang ingin kamu tanyakan?'
    ]);
  }

  // Makan
  else if (/makan|lapar|masakan|kuliner/.test(text) && detectIntent(text) !== 'story') {
    lastTopic = 'makan';
    reply = randomReply([
      'Wkwk jadi lapar nih! Kamu tadi makan apa?',
      'Jangan sampai telat makan ya bro.',
      'Kalau boleh tahu, makanan favoritmu apa?',
      'Wah, ngomongin makanan memang nggak ada habisnya!'
    ]);
  }

  // Tidur
  else if (/tidur|ngantuk|istirahat/.test(text) && detectIntent(text) !== 'story') {
    lastTopic = 'tidur';
    reply = randomReply([
      'Istirahat yang cukup ya bro!',
      'Kalau sudah ngantuk, jangan dipaksakan.',
      'Semoga tidurmu nyenyak dan bangun dengan segar.',
      'Wkwk sepertinya sudah waktunya istirahat nih.'
    ]);
  }

  // Humor
  else if (/jokes|lelucon|humor|tebak.tebakan|lucu|ngakak/.test(text) && detectIntent(text) !== 'story') {
    lastTopic = 'humor';
    reply = randomReply([
      'Kenapa komputer suka dingin? Karena banyak Windows! 😂',
      'Kenapa buku matematika sedih? Karena banyak masalah!',
      'Apa bedanya kamu sama kalender? Kalender punya tanggal, kamu punya kenangan. Wkwk!',
      'Kenapa ikan hidup di air? Karena kalau di darat namanya jalan-jalan! 😂',
      'Mau dengar jokes lagi? Aku masih punya banyak!'
    ]);
  }

  // Pengetahuan dasar HTML
  else if (/(apa itu|pengertian|jelaskan|fungsi)\s+html|html\s+(itu apa|adalah)/.test(text)) {
    lastTopic = "teknologi";
    reply = "HTML adalah bahasa markup yang digunakan untuk menyusun struktur halaman website. HTML menentukan bagian seperti judul, paragraf, gambar, tautan, dan tombol. Contohnya, tag <h1> digunakan untuk judul dan tag <p> untuk paragraf. HTML bekerja bersama CSS dan JavaScript untuk membangun website. 😁";
  }

  // Pengetahuan dasar CSS
  else if (/(apa itu|pengertian|jelaskan|fungsi)\s+css|css\s+(itu apa|adalah)/.test(text)) {
    lastTopic = "teknologi";
    reply = "CSS adalah bahasa stylesheet yang digunakan untuk mengatur tampilan halaman website. Dengan CSS, kita bisa mengatur warna, ukuran teks, jarak, tata letak, dan desain agar website terlihat menarik serta responsif. HTML menyusun struktur, CSS mengatur tampilan, dan JavaScript menambahkan interaksi. 😁";
  }

  // Pengetahuan dasar JavaScript
  else if (/(apa itu|pengertian|jelaskan|fungsi)\s+javascript|javascript\s+(itu apa|adalah)/.test(text)) {
    lastTopic = "teknologi";
    reply = "JavaScript adalah bahasa pemrograman yang digunakan untuk membuat halaman website menjadi interaktif. Contohnya, JavaScript bisa mengatur tombol, memproses input pengguna, menampilkan pesan, dan mengambil data dari server. HTML digunakan untuk struktur halaman, CSS untuk tampilannya, sedangkan JavaScript untuk perilakunya. 😁";
  }

  // Knowledge Response V1: Manfaat belajar pemrograman
  else if (
    /manfaat|keuntungan|kegunaan|mengapa|kenapa|alasan/.test(text) &&
    /belajar|pemrograman|programming|coding|ngoding/.test(text)
  ) {
    lastTopic = 'teknologi';
    reply = "Belajar pemrograman punya banyak manfaat, bro! 🧠\n\n1. Melatih logika dan kemampuan memecahkan masalah.\n2. Membantu membuat website dan aplikasi.\n3. Mengotomatisasi pekerjaan.\n4. Mengembangkan kreativitas.\n5. Membuka peluang karier di bidang teknologi.\n\nKamu bisa mulai belajar dari HTML, CSS, dan JavaScript. Semangat belajar! 🚀";
  }

  // Teknologi
  else if (/teknologi|komputer|hp|android|internet|aplikasi|website|html|css|javascript|coding|ngoding|program/.test(text) && detectIntent(text) !== 'story' && !/^(terus|lalu|kemudian|habis itu|setelah itu|bagaimana|gimana)/i.test(text)) {
    lastTopic = 'teknologi';
    reply = randomReply([
      'Wah, aku suka topik teknologi! Mau bahas apa?',
      'Teknologi berkembang cepat banget ya bro.',
      'Mau belajar coding? Aku bisa bantu menjelaskan dasarnya.',
      'Ada masalah dengan HP atau aplikasi kamu?'
    ]);
  }

  // Penipuan dan keamanan
  else if (/penipuan|ditipu|scam|penipu|otp|password|kata sandi/.test(text)) {
    lastTopic = 'keamanan';
    reply = randomReply([
      'Hati-hati bro! Jangan berikan OTP, PIN, atau kata sandi kepada siapa pun.',
      'Jangan buru-buru mengirim uang. Periksa dulu identitas orang tersebut.',
      'Kalau ada tawaran yang terlalu bagus, pastikan kebenarannya.',
      'Kalau merasa ditipu, simpan bukti percakapan dan segera laporkan.'
    ]);
  }

  // Nama Faldo
  else if (/nama kamu|siapa kamu|kamu siapa/.test(text)) {
    lastTopic = 'identitas';
    reply = 'Namaku Bot AI Faldo! Teman ngobrol digital yang siap membantu kamu. 😁';
  }

  // Terima kasih
  else if (/terima kasih|makasih|thanks|tengkyu/.test(text)) {
    reply = randomReply([
      'Sama-sama bro! ❤️',
      'Dengan senang hati!',
      'Wkwk siap! Senang bisa membantu.',
      'Nggak perlu sungkan, bro!'
    ]);
  }

  // Respons lanjutan berdasarkan topik terakhir
  else if (/^(iya|ya|yoi|betul|benar|bener|wkwk|hehe|haha|hahaha)$/i.test(text)) {
    const followUps = {
      santai: ['Nah, santai aja bro. Aku temenin ngobrol.', 'Wkwk siap! Kita ngobrol pelan-pelan aja.'],
      sedih: ['Aku dengerin bro. Mau cerita lebih lanjut?', 'Semoga kamu segera merasa lebih baik ya.'],
      senang: ['Hehehe, pertahankan semangat itu bro!', 'Asyik! Semoga makin banyak kabar baik.'],
      cinta: ['Hehehe, sepertinya ada cerita menarik nih.', 'Lanjut dong bro, aku penasaran.'],
      belajar: ['Semangat terus ya bro!', 'Kalau ada yang sulit, kita bahas bareng.'],
        grammar: ["Yuk bro, coba jawab latihan tadi: I study English every day artinya apa?", "Siap! Kita lanjut Grammar pelan-pelan. Coba jawab latihan tadi dulu ya."],
      humor: ['Wkwkwk! Mau satu jokes lagi?', 'Hahaha, berhasil bikin ketawa nih!'],
      default: ['Hehehe, lanjut bro!', 'Siap! Aku dengerin.', 'Wkwk, ada cerita lain?']
    };
    reply = randomReply(followUps[lastTopic] || followUps.default);
  }

  // Smart Follow-up: memahami topik teknologi sebelumnya
  else if (
    previousUserMessage &&
    /(kegunaannya|manfaatnya|contohnya|fungsi|kelebihannya)/.test(text) &&
    /(javascript|html|css)/i.test(previousUserMessage)
  ) {
    if (/javascript/i.test(previousUserMessage)) {
      reply = "JavaScript berguna untuk membuat website interaktif, bro! 😁 Contohnya, membuat tombol yang bisa diklik, memeriksa formulir, menampilkan pesan, dan mengambil data dari server.";
    } else if (/html/i.test(previousUserMessage)) {
      reply = "HTML berguna untuk menyusun struktur dan isi website, bro! 😁 HTML digunakan untuk membuat judul, paragraf, gambar, tautan, tabel, dan berbagai elemen halaman.";
    } else {
      reply = "CSS berguna untuk mengatur tampilan website, bro! 😁 Dengan CSS, kita bisa mengubah warna, ukuran tulisan, jarak, tata letak, dan membuat website responsif.";
    }
  }

  // Memahami pertanyaan lanjutan berdasarkan riwayat
  else if (previousUserMessage && /(kegunaannya|manfaatnya|kelebihannya|kekurangannya|contohnya|maksudnya|bagaimana caranya)/.test(text)) {
    reply = `Kamu sedang melanjutkan pertanyaan sebelumnya: "${previousUserMessage}". Aku menangkap kamu ingin tahu lebih lanjut, bro. Bisa sebutkan bagian yang ingin kamu bahas supaya aku tidak salah memahami maksudmu? 😁`;
  }

  // Smart Conversation Context V4
    else if (
      previousUserMessage &&
      /^(terus|lalu|kemudian|habis itu|setelah itu)\b|^(dia|mereka)\s+(menjawab|jawab|bilang|berkata)\b|^(aku|saya|gue|gw)\s+(harus|sebaiknya)\s+(bagaimana|gimana|apa)\b|^(bagaimana|gimana)\s+(selanjutnya|setelah itu|cara)\b|^(bagaimana|gimana)\s+(cara\s+)?(menyusun|membuat|mengatur|menambahkan|memulai|menulis|menggunakan|menerapkan)\b/i.test(text)
    ) {
      const previous = previousUserMessage.toLowerCase();
      const askingAdvice = /^(aku|saya|gue|gw)\s+(harus|sebaiknya)/i.test(text);
      const askingResponse = /^(dia|mereka)\s+(menjawab|jawab|bilang|berkata)/i.test(text);
      const relationshipContext = /(teman|sahabat|persahabatan|kawan|keluarga|ayah|ibu|adik|kakak)/i.test(previous);
      const schoolContext = /(sekolah|pondok|pesantren|guru|ustaz|ustadz|pelajaran|ujian)/i.test(previous);
      const technologyContext = /(html|css|javascript|coding|ngoding|komputer|website|aplikasi)/i.test(previous);

      if (askingResponse) {
        reply = "Aku belum tahu apa yang dia jawab, bro. Ceritakan dulu responsnya, nanti kita coba pahami bersama.";
      } else if (askingAdvice && relationshipContext) {
        lastTopic = 'teman';
        reply = "Kalau ini masih tentang sahabat atau keluargamu tadi, jangan terburu-buru mengambil keputusan, bro. Ceritakan apa yang paling kamu khawatirkan. Kita pikirkan pilihan yang baik bersama.";
      } else if (askingAdvice && schoolContext) {
        lastTopic = 'belajar';
        reply = "Kalau ini masih tentang sekolah atau pelajaranmu tadi, kita cari jalan keluarnya pelan-pelan. Bagian mana yang paling membuatmu bingung, bro?";
      } else if (askingAdvice && technologyContext) {
        lastTopic = 'teknologi';
        reply = "Kita lanjutkan masalah teknologi yang kamu ceritakan tadi, bro. Jelaskan bagian yang sedang kamu hadapi supaya aku bisa membantu langkah demi langkah.";
      } else if (askingAdvice) {
        reply = "Aku ingin memberi saran yang sesuai dengan ceritamu tadi, bro. Bisa jelaskan sedikit lagi situasinya dan pilihan yang sedang kamu pertimbangkan?";
      } else if (relationshipContext) {
        lastTopic = 'teman';
        reply = "Ohh, ini masih tentang sahabat atau keluargamu tadi ya bro. Aku masih mengikuti ceritamu. Apa yang terjadi setelah itu?";
      } else if (schoolContext) {
        lastTopic = 'belajar';
        reply = "Ini masih tentang sekolah atau pelajaranmu tadi ya bro. Apa yang terjadi selanjutnya?";
      } else if (technologyContext) {
        lastTopic = 'teknologi';

        if (/website|html|css/i.test(previous)) {
          if (/struktur\s+html|html.*struktur|menyusun.*html/i.test(text)) {
            reply = [
              "Untuk menyusun struktur HTML, bro, mulai dari kerangka dasar berikut:",
              "",
              "```html",
              "<!DOCTYPE html>",
              "<html lang=\"id\">",
              "<head>",
              "  <meta charset=\"UTF-8\">",
              "  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">",
              "  <title>Website Pertamaku</title>",
              "</head>",
              "<body>",
              "  <h1>Halo, dunia!</h1>",
              "  <p>Ini halaman pertamaku.</p>",
              "</body>",
              "</html>",
              "```",
              "",
              "HEAD berisi informasi halaman, sedangkan BODY berisi konten yang terlihat oleh pengunjung. Setelah itu, kita bisa menghubungkan CSS untuk mengatur tampilannya. 😁"
            ].join("\n");
          } else {
            reply = "Kalau kamu sedang membuat website dengan HTML dan CSS, bro, langkah berikutnya adalah menyusun struktur halaman menggunakan HTML, lalu mengatur tampilannya dengan CSS. Setelah itu, kita bisa menambahkan JavaScript agar website lebih interaktif. Kamu bisa mulai dari halaman sederhana dulu. 😁";
          }
        } else if (/javascript|coding|ngoding|program/i.test(previous)) {
          reply = "Kita bisa lanjutkan proses coding tadi, bro. Pastikan dulu tujuan programnya, susun langkah-langkahnya, lalu kerjakan dan uji sedikit demi sedikit. Bagian mana yang ingin kamu buat berikutnya? 😁";
        } else {
          reply = "Kita masih membahas topik teknologi tadi, bro. Ceritakan bagian yang ingin kamu lanjutkan supaya aku bisa membantu lebih tepat. 😁";
        }
      } else {
        reply = "Aku masih mengikuti cerita atau pertanyaanmu sebelumnya, bro. Lanjutkan saja, apa yang terjadi setelah itu?";
      }
    }

  // Pertanyaan yang belum dikenali
  else if (detectQuestion(text)) {
    reply = "Pertanyaan bagus, bro! 😁 Maaf, saat ini aku belum punya pengetahuan yang cukup untuk menjawab pertanyaan itu dengan akurat. Aku tidak mau asal menjawab. Coba berikan sedikit konteks atau tanyakan dengan cara lain ya!";
  }

  // Smart Conversation Engine V3
  else {
    const intent = detectIntent(text);

    if (intent === "help") {
      reply = "Siap bro! 😁 Aku akan coba bantu. Ceritakan lebih detail apa yang kamu butuhkan ya.";
    } else if (intent === "story") {
      reply = "Aku dengerin, bro. 😁 Ceritakan saja pelan-pelan. Apa yang terjadi selanjutnya?";
    } else if (intent === "casual") {
      reply = "Wkwk, ayo ngobrol bro! 😁 Lagi ada cerita apa hari ini?";
    } else {
      reply = randomReply([
        'Ohh begitu bro. Bisa ceritakan lebih lanjut?',
        'Wah, menarik juga! Terus bagaimana?',
        'Aku dengerin, bro. Lanjut aja.',
        'Hmm, aku ingin memahami maksudmu. Bisa jelaskan sedikit lagi?',
        'Oalah begitu. Menurutmu bagaimana?',
        'Wah, baru tahu aku! Ceritain lagi dong.',
        'Hehehe, terus apa yang terjadi?',
        'Aku paham sebagian ceritamu. Boleh lanjut?',
        'Menarik nih! Ada hal lain yang ingin kamu ceritakan?',
        'Santai bro, kita ngobrol aja. 😁'
      ]);
    }
  }

  history.push({ role: 'assistant', text: reply });
  if (history.length > 12) history.shift();

  Object.assign(session, { lastTopic, examMode, examSubjects, selectedSubject, grammarStep, lastEmotion, emotionTurnsRemaining });

  return reply;
}

// Verifikasi WhatsApp
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }

  res.sendStatus(403);
});

// Webhook WhatsApp
app.post('/webhook', (req, res) => {
  console.log('Pesan WhatsApp masuk:', JSON.stringify(req.body));
  res.sendStatus(200);
});

// Chat Faldo
app.post('/api/chat', async (req, res) => {
  const message = req.body.message;
  const sessionId = req.body.sessionId;

  if (typeof sessionId !== "string" || !/^[a-zA-Z0-9-]{1,100}$/.test(sessionId)) {
    return res.status(400).json({ error: "ID sesi tidak valid." });
  }

  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({
      error: 'Pesan tidak boleh kosong.'
    });
  }

  if (message.length > 2000) {
    return res.status(400).json({
      error: 'Pesan terlalu panjang bro.'
    });
  }

  try {
    const memory = await loadMemory(sessionId);
    console.log('Memory V5 dimuat:', memory.facts.length, 'fakta');

    const fact = extractMemoryFact(message);
if (fact !== null && fact.length === 0) {
  return res.json({
    reply: 'Faktanya belum diisi, bro. Coba tulis fakta yang ingin aku ingat.'
  });
}

if (fact !== null && fact.length > 200) {
  return res.json({
    reply: 'Faktanya terlalu panjang, bro. Maksimal 200 karakter ya.'
  });
}

    if (fact) {
      const exists = memory.facts.some(
        item => item.toLowerCase() === fact.toLowerCase()
      );

      if (!exists) {
        memory.facts.push(fact);
        await saveMemory(sessionId, memory);
      }

      return res.json({
        reply: exists
          ? 'Fakta itu sudah tersimpan di ingatanku, bro! 🧠'
          : 'Siap bro! Aku sudah menyimpan fakta itu di ingatanku. 🧠'
      });
    }

    const asksMemorySummary =
      /^(?:apa\s+)?(?:saja\s+)?(?:yang\s+)?kamu\s+ingat\s+(?:tentang|dari)\s+(?:saya|aku)\??$/i
        .test(message.trim());

    if (asksMemorySummary) {
      if (memory.facts.length === 0) {
        return res.json({
          reply: 'Aku belum menyimpan fakta tentangmu, bro. 🧠'
        });
      }

      const summary = memory.facts
        .map((item, index) => `${index + 1}. ${item}`)
        .join('\n');

      return res.json({
        reply: `Ini yang aku ingat tentangmu, bro:\n${summary} 🧠`
      });
    }

    const rememberedFact = findMemoryFact(message, memory.facts);

    if (rememberedFact) {
      return res.json({
        reply: `Aku ingat, bro: ${rememberedFact}! 🧠`
      });
    }

    res.json({ reply: faldoReply(message, sessionId) });
  } catch (error) {
    console.error('Memory V5 error:', error);
    res.status(500).json({
      error: 'Terjadi kesalahan saat memproses memori.'
    });
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`BOT AI FALDO AKTIF DI PORT ${PORT}`);
});

