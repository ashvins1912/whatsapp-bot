export interface IndianStateInfo {
  name: string;
  capital: string;
  type: 'state' | 'ut';
  region: string;
  famousFor: string;
  aliases?: string[];
  nickname?: string;
}

export interface WorldCountryInfo {
  name: string;
  capital: string;
  continent: string;
  currency: string;
  famousFor: string;
  aliases?: string[];
}

export interface GeneralFactEntry {
  id: string;
  category: 'india' | 'international' | 'science_geo';
  keywords: string[];
  en: string;
  hiLatn: string;
}

export interface NewsIntentResult {
  isNews: boolean;
  query: string;
  scope: 'india' | 'world' | 'topic';
}

export interface GeneralKnowledgeMatch {
  topic: string;
  category: 'india_state' | 'india' | 'international' | 'science_geo';
  language: 'en' | 'hi-Latn';
  reply: string;
}

export const INDIAN_STATES_AND_UTS: IndianStateInfo[] = [
  { name: 'Andhra Pradesh', capital: 'Amaravati', type: 'state', region: 'South India', famousFor: 'Tirupati temple, rich Telugu culture, Kuchipudi dance, and spicy coastal cuisine', aliases: ['ap', 'andhra'] },
  { name: 'Arunachal Pradesh', capital: 'Itanagar', type: 'state', region: 'Northeast India', famousFor: 'Tawang Monastery, misty Himalayan valleys, and the first sunrise in India', nickname: 'Land of the Rising Sun' },
  { name: 'Assam', capital: 'Dispur', type: 'state', region: 'Northeast India', famousFor: 'Assam tea gardens, Kaziranga National Park (one-horned rhino), Bihu festival, and the Brahmaputra river' },
  { name: 'Bihar', capital: 'Patna', type: 'state', region: 'East India', famousFor: 'Nalanda University heritage, Bodh Gaya, Madhubani art, and Litti Chokha' },
  { name: 'Chhattisgarh', capital: 'Raipur', type: 'state', region: 'Central India', famousFor: 'Chitrakote Falls, dense forests, tribal crafts, and ancient temples', aliases: ['cg'] },
  { name: 'Goa', capital: 'Panaji', type: 'state', region: 'West India', famousFor: 'scenic beaches, Portuguese heritage churches, Dudhsagar Falls, and relaxed coastal vibes' },
  { name: 'Gujarat', capital: 'Gandhinagar', type: 'state', region: 'West India', famousFor: 'Statue of Unity, Gir lions, Rann of Kutch, Navratri garba, and vibrant textiles', aliases: ['gj'] },
  { name: 'Haryana', capital: 'Chandigarh', type: 'state', region: 'North India', famousFor: 'agricultural heartland, Olympic sports champions, Kurukshetra, and Gurugram tech hub', aliases: ['hr'] },
  { name: 'Himachal Pradesh', capital: 'Shimla', type: 'state', region: 'North India', famousFor: 'snowy hill stations like Shimla, Manali, and Dharamshala, apple orchards, and mountain trails', aliases: ['hp', 'himachal'] },
  { name: 'Jharkhand', capital: 'Ranchi', type: 'state', region: 'East India', famousFor: 'waterfalls, rich mineral reserves, Betla National Park, and tribal heritage', aliases: ['jh'] },
  { name: 'Karnataka', capital: 'Bengaluru', type: 'state', region: 'South India', famousFor: 'India’s tech hub, Mysuru Palace, Hampi ruins, Coorg coffee, and lush Western Ghats', aliases: ['ka'], nickname: 'Silicon Valley of India (Bengaluru)' },
  { name: 'Kerala', capital: 'Thiruvananthapuram', type: 'state', region: 'South India', famousFor: 'tranquil backwaters, Munnar tea hills, Ayurveda, Kathakali, and high literacy', aliases: ['kl'], nickname: "God's Own Country" },
  { name: 'Madhya Pradesh', capital: 'Bhopal', type: 'state', region: 'Central India', famousFor: 'Khajuraho temples, Sanchi Stupa, Kanha & Bandhavgarh tiger reserves, and Indore food', aliases: ['mp'], nickname: 'Heart of India' },
  { name: 'Maharashtra', capital: 'Mumbai', type: 'state', region: 'West India', famousFor: 'Mumbai (Gateway of India & Bollywood), Ajanta-Ellora caves, Pune, and Sahyadri forts', aliases: ['mh'] },
  { name: 'Manipur', capital: 'Imphal', type: 'state', region: 'Northeast India', famousFor: 'Loktak Lake with floating islands, classical Manipuri dance, and Sangai deer' },
  { name: 'Meghalaya', capital: 'Shillong', type: 'state', region: 'Northeast India', famousFor: 'living root bridges, Cherrapunji & Mawsynram rainfall, waterfalls, and music culture', nickname: 'Abode of Clouds' },
  { name: 'Mizoram', capital: 'Aizawl', type: 'state', region: 'Northeast India', famousFor: 'rolling green hills, bamboo dance (Cheraw), and peaceful mountain towns' },
  { name: 'Nagaland', capital: 'Kohima', type: 'state', region: 'Northeast India', famousFor: 'Hornbill Festival, Naga warrior heritage, and scenic Dzükou Valley' },
  { name: 'Odisha', capital: 'Bhubaneswar', type: 'state', region: 'East India', famousFor: 'Konark Sun Temple, Puri Jagannath Temple, Chilika Lake, and Odissi dance', aliases: ['orissa'] },
  { name: 'Punjab', capital: 'Chandigarh', type: 'state', region: 'North India', famousFor: 'Golden Temple in Amritsar, bhangra, warm hospitality, and hearty Punjabi food', aliases: ['pb'], nickname: 'Land of Five Rivers' },
  { name: 'Rajasthan', capital: 'Jaipur', type: 'state', region: 'North India', famousFor: 'royal palaces and forts, Thar Desert, Jaipur, Udaipur, Jodhpur, and colourful folk culture', aliases: ['rj'], nickname: 'Land of Kings' },
  { name: 'Sikkim', capital: 'Gangtok', type: 'state', region: 'Northeast India', famousFor: 'Kanchenjunga views, Buddhist monasteries, organic farming, and clean mountain valleys' },
  { name: 'Tamil Nadu', capital: 'Chennai', type: 'state', region: 'South India', famousFor: 'Dravidian temples like Madurai & Thanjavur, Marina Beach, Carnatic music, and filter coffee', aliases: ['tn', 'tamilnadu'] },
  { name: 'Telangana', capital: 'Hyderabad', type: 'state', region: 'South India', famousFor: 'Charminar, Hyderabadi biryani, Golconda Fort, and a booming IT & pharma ecosystem', aliases: ['ts'] },
  { name: 'Tripura', capital: 'Agartala', type: 'state', region: 'Northeast India', famousFor: 'Ujjayanta Palace, Neermahal water palace, and bamboo handicrafts' },
  { name: 'Uttar Pradesh', capital: 'Lucknow', type: 'state', region: 'North India', famousFor: 'Taj Mahal in Agra, Varanasi ghats, Ayodhya, Prayagraj, and Awadhi cuisine', aliases: ['up'] },
  { name: 'Uttarakhand', capital: 'Dehradun (winter) & Gairsain (summer)', type: 'state', region: 'North India', famousFor: 'Himalayan peaks, Rishikesh, Haridwar, Nainital, and Jim Corbett National Park', aliases: ['uk'], nickname: 'Devbhoomi' },
  { name: 'West Bengal', capital: 'Kolkata', type: 'state', region: 'East India', famousFor: 'Howrah Bridge, Durga Puja, Darjeeling tea, Sundarbans, and rich literary heritage', aliases: ['wb', 'bengal'] },
  // 8 Union Territories
  { name: 'Andaman and Nicobar Islands', capital: 'Sri Vijaya Puram (Port Blair)', type: 'ut', region: 'Bay of Bengal', famousFor: 'turquoise beaches, coral reefs, and Cellular Jail history', aliases: ['andaman', 'nicobar'] },
  { name: 'Chandigarh', capital: 'Chandigarh', type: 'ut', region: 'North India', famousFor: 'planned modernist architecture, Rock Garden, and Sukhna Lake' },
  { name: 'Dadra and Nagar Haveli and Daman and Diu', capital: 'Daman', type: 'ut', region: 'West India', famousFor: 'calm coastal beaches, Portuguese forts, and green landscapes', aliases: ['daman', 'diu', 'dadra'] },
  { name: 'Delhi (NCT)', capital: 'New Delhi', type: 'ut', region: 'North India', famousFor: 'India Gate, Red Fort, Qutub Minar, Parliament, and amazing street food', aliases: ['delhi', 'new delhi', 'nct'] },
  { name: 'Jammu and Kashmir', capital: 'Srinagar (summer) & Jammu (winter)', type: 'ut', region: 'North India', famousFor: 'Dal Lake, Gulmarg, Vaishno Devi, saffron fields, and Himalayan scenery', aliases: ['jammu', 'kashmir', 'j&k', 'jk'] },
  { name: 'Ladakh', capital: 'Leh', type: 'ut', region: 'North India', famousFor: 'Pangong Lake, high mountain passes, monasteries, and stargazing skies' },
  { name: 'Lakshadweep', capital: 'Kavaratti', type: 'ut', region: 'Arabian Sea', famousFor: 'coral atolls, crystal-clear lagoons, and peaceful island life' },
  { name: 'Puducherry', capital: 'Puducherry', type: 'ut', region: 'South India', famousFor: 'French Quarter architecture, Auroville, and serene beachfront promenades', aliases: ['pondicherry', 'pondy'] },
];

export const WORLD_COUNTRIES: WorldCountryInfo[] = [
  { name: 'India', capital: 'New Delhi', continent: 'Asia', currency: 'Indian Rupee (INR)', famousFor: 'diverse cultures, the Taj Mahal, spices, yoga, and space exploration' },
  { name: 'United States', capital: 'Washington, D.C.', continent: 'North America', currency: 'US Dollar (USD)', famousFor: 'diverse states, global tech hubs, Hollywood, and national parks', aliases: ['usa', 'us', 'america', 'united states of america'] },
  { name: 'United Kingdom', capital: 'London', continent: 'Europe', currency: 'Pound Sterling (GBP)', famousFor: 'historic landmarks like Big Ben, literature, football, and royal heritage', aliases: ['uk', 'britain', 'england'] },
  { name: 'Japan', capital: 'Tokyo', continent: 'Asia', currency: 'Japanese Yen (JPY)', famousFor: 'bullet trains, cherry blossoms, technology, anime, and cuisine' },
  { name: 'France', capital: 'Paris', continent: 'Europe', currency: 'Euro (EUR)', famousFor: 'the Eiffel Tower, art museums like the Louvre, fashion, and pastries' },
  { name: 'Germany', capital: 'Berlin', continent: 'Europe', currency: 'Euro (EUR)', famousFor: 'engineering, castles, classical music, and historic cities' },
  { name: 'Italy', capital: 'Rome', continent: 'Europe', currency: 'Euro (EUR)', famousFor: 'the Colosseum, Venice canals, Renaissance art, pizza, and pasta' },
  { name: 'Spain', capital: 'Madrid', continent: 'Europe', currency: 'Euro (EUR)', famousFor: 'flamenco, Barcelona’s architecture, football, and sunny coasts' },
  { name: 'Canada', capital: 'Ottawa', continent: 'North America', currency: 'Canadian Dollar (CAD)', famousFor: 'Niagara Falls, maple syrup, Rocky Mountains, and friendly cities' },
  { name: 'Australia', capital: 'Canberra', continent: 'Oceania', currency: 'Australian Dollar (AUD)', famousFor: 'the Great Barrier Reef, Sydney Opera House, kangaroos, and beaches' },
  { name: 'China', capital: 'Beijing', continent: 'Asia', currency: 'Chinese Yuan (CNY)', famousFor: 'the Great Wall, ancient history, pandas, and rapid modern growth' },
  { name: 'Russia', capital: 'Moscow', continent: 'Europe / Asia', currency: 'Russian Ruble (RUB)', famousFor: 'being the largest country by area, the Kremlin, ballet, and Lake Baikal' },
  { name: 'Brazil', capital: 'Brasília', continent: 'South America', currency: 'Brazilian Real (BRL)', famousFor: 'the Amazon rainforest, Rio Carnival, Christ the Redeemer, and football' },
  { name: 'UAE', capital: 'Abu Dhabi', continent: 'Asia', currency: 'UAE Dirham (AED)', famousFor: 'Dubai’s Burj Khalifa, desert safaris, and global travel hub', aliases: ['united arab emirates', 'dubai'] },
  { name: 'Saudi Arabia', capital: 'Riyadh', continent: 'Asia', currency: 'Saudi Riyal (SAR)', famousFor: 'Makkah and Madinah, vast deserts, and rich heritage', aliases: ['ksa'] },
  { name: 'Singapore', capital: 'Singapore', continent: 'Asia', currency: 'Singapore Dollar (SGD)', famousFor: 'Garden City skyline, Marina Bay Sands, street food, and ultra-clean transit' },
  { name: 'South Korea', capital: 'Seoul', continent: 'Asia', currency: 'South Korean Won (KRW)', famousFor: 'K-pop, K-dramas, cutting-edge tech, and delicious Korean cuisine', aliases: ['korea'] },
  { name: 'Nepal', capital: 'Kathmandu', continent: 'Asia', currency: 'Nepalese Rupee (NPR)', famousFor: 'Mount Everest, Himalayan trekking, and Lumbini' },
  { name: 'Sri Lanka', capital: 'Sri Jayawardenepura Kotte & Colombo', continent: 'Asia', currency: 'Sri Lankan Rupee (LKR)', famousFor: 'Ceylon tea, golden beaches, Sigiriya Rock, and wildlife' },
  { name: 'Bangladesh', capital: 'Dhaka', continent: 'Asia', currency: 'Bangladeshi Taka (BDT)', famousFor: 'the Sundarbans, river deltas, textiles, and Bengali literature' },
  { name: 'Egypt', capital: 'Cairo', continent: 'Africa', currency: 'Egyptian Pound (EGP)', famousFor: 'the Great Pyramids of Giza, the Sphinx, and the Nile River' },
  { name: 'South Africa', capital: 'Pretoria, Cape Town & Bloemfontein', continent: 'Africa', currency: 'South African Rand (ZAR)', famousFor: 'Table Mountain, safari wildlife, and Nelson Mandela’s legacy' },
  { name: 'Switzerland', capital: 'Bern', continent: 'Europe', currency: 'Swiss Franc (CHF)', famousFor: 'the Alps, scenic trains, watches, and chocolate' },
  { name: 'Thailand', capital: 'Bangkok', continent: 'Asia', currency: 'Thai Baht (THB)', famousFor: 'temples, tropical islands, night markets, and flavorful street food' },
  { name: 'Indonesia', capital: 'Jakarta', continent: 'Asia', currency: 'Indonesian Rupiah (IDR)', famousFor: 'Bali, thousands of islands, volcanoes, and rich cultural diversity' },
];

const GENERAL_FACTS: GeneralFactEntry[] = [
  {
    id: 'india-states-count',
    category: 'india',
    keywords: ['how many states', 'kitne states', 'kitne rajya', 'states in india', 'union territories', 'kendra shasit'],
    en: 'India currently has 28 states and 8 union territories. Each one has its own language flavour, food, festivals, and unique history — from the Himalayas in the north to the coastal south.',
    hiLatn: 'India mein abhi 28 states aur 8 union territories hain! Har state ki apni alag bhasha, khana, tyohaar aur khaas pehchan hai.',
  },
  {
    id: 'india-overview',
    category: 'india',
    keywords: ['about india', 'tell me about india', 'india ke baare', 'bharat ke baare', 'facts about india', 'what is india'],
    en: 'India is the world’s largest democracy with 28 states and 8 union territories, and its capital is New Delhi. It is home to incredible cultural diversity, the Himalayas, the Taj Mahal, ISRO’s space milestones, vibrant festivals like Diwali, Holi, and Eid, and a rich culinary tradition across every region.',
    hiLatn: 'India duniya ki sabse badi democracy hai — isme 28 states aur 8 union territories hain, aur capital New Delhi hai. Yahan ki culture, khana, tyohaar, Taj Mahal, Himalayas aur ISRO ke achievements sach mein proud karne layak hain!',
  },
  {
    id: 'india-national-symbols',
    category: 'india',
    keywords: ['national symbol', 'national symbols', 'national animal', 'national bird', 'national flower', 'national anthem', 'national song', 'national tree', 'national emblem', 'rashtriya'],
    en: 'Here are India’s classic national symbols:\n• Animal: Bengal Tiger\n• Bird: Indian Peacock\n• Flower: Lotus\n• Tree: Banyan\n• Anthem: Jana Gana Mana (by Rabindranath Tagore)\n• Song: Vande Mataram (by Bankim Chandra Chatterjee)\n• Emblem: Lion Capital of Ashoka (Satyameva Jayate)',
    hiLatn: 'India ke main national symbols yeh hain:\n• Animal: Bengal Tiger\n• Bird: Peacock (Mor)\n• Flower: Lotus (Kamal)\n• Tree: Banyan (Bargad)\n• National Anthem: Jana Gana Mana\n• National Song: Vande Mataram\n• Emblem: Ashoka Lion Capital ("Satyameva Jayate")',
  },
  {
    id: 'india-independence-republic',
    category: 'india',
    keywords: ['independence day', 'republic day', 'swatantrata', 'gantantra', '15 august', '26 january'],
    en: 'India celebrates Independence Day on 15 August (marking independence in 1947) and Republic Day on 26 January (marking the Constitution coming into effect in 1950).',
    hiLatn: 'India mein Independence Day 15 August (1947 mein azaadi) aur Republic Day 26 January (1950 mein Constitution laagu hua tha) ko manaya jaata hai!',
  },
  {
    id: 'india-isro',
    category: 'india',
    keywords: ['isro', 'chandrayaan', 'mangalyaan', 'aditya l1', 'indian space'],
    en: 'ISRO (Indian Space Research Organisation), based in Bengaluru, has achieved remarkable milestones — including Chandrayaan-3’s historic landing near the Moon’s south pole in 2023, the Mars Orbiter Mission (Mangalyaan), and the Aditya-L1 solar observatory.',
    hiLatn: 'Bengaluru-based ISRO ne kamaal ke milestones achieve kiye hain — Chandrayaan-3 ne 2023 mein Moon ke south pole ke paas historic landing ki, Mangalyaan ne pehli hi koshish mein Mars orbit reach kiya, aur Aditya-L1 Sun ko study kar raha hai!',
  },
  {
    id: 'india-rivers',
    category: 'india',
    keywords: ['rivers of india', 'longest river in india', 'ganga', 'brahmaputra', 'godavari', 'bharat ki nadi'],
    en: 'Major rivers in India include the Ganga, Yamuna, Brahmaputra, Indus, Godavari, Krishna, Narmada, and Kaveri. The Ganga is the longest river flowing primarily within India, while Godavari is often called the "Dakshin Ganga".',
    hiLatn: 'India ki main nadiyan Ganga, Yamuna, Brahmaputra, Godavari, Krishna, Narmada aur Kaveri hain. Ganga India ke andar behne wali sabse lambi nadi hai, aur Godavari ko "Dakshin Ganga" bhi kehte hain.',
  },
  {
    id: 'india-currency',
    category: 'india',
    keywords: ['currency of india', 'indian currency', 'india ki currency', 'rupee'],
    en: 'The official currency of India is the Indian Rupee (INR, symbol ₹), issued by the Reserve Bank of India (RBI).',
    hiLatn: 'India ki official currency Indian Rupee (INR, symbol ₹) hai, jise Reserve Bank of India (RBI) issue karta hai.',
  },
  {
    id: 'world-continents-oceans',
    category: 'international',
    keywords: ['continents', 'mahadeep', 'how many oceans', 'largest ocean', 'oceans of the world'],
    en: 'Earth has 7 continents (Asia, Africa, North America, South America, Antarctica, Europe, and Australia/Oceania) and 5 oceans (Pacific, Atlantic, Indian, Southern, and Arctic). Asia is the largest continent and the Pacific is the largest ocean.',
    hiLatn: 'Earth par 7 continents (Asia, Africa, North America, South America, Antarctica, Europe aur Australia) aur 5 oceans (Pacific, Atlantic, Indian, Southern aur Arctic) hain. Sabse bada continent Asia aur sabse bada ocean Pacific hai!',
  },
  {
    id: 'world-superlatives',
    category: 'science_geo',
    keywords: ['highest mountain', 'mount everest', 'longest river', 'largest desert', 'largest country', 'smallest country', 'sabse uncha', 'sabse bada'],
    en: 'A few fun world geography facts:\n• Highest peak: Mount Everest (8,848.86 m, Nepal/Tibet)\n• Longest river: Nile (about 6,650 km, closely followed by the Amazon)\n• Largest hot desert: Sahara (Africa)\n• Largest country by area: Russia\n• Smallest country: Vatican City',
    hiLatn: 'Kuch interesting world geography facts:\n• Sabse uncha pahaad: Mount Everest (8,848.86 m)\n• Sabse lambi nadi: Nile (aur doosri Amazon)\n• Sabse bada hot desert: Sahara (Africa)\n• Area ke hisaab se sabse bada desh: Russia\n• Sabse chhota desh: Vatican City',
  },
  {
    id: 'world-un',
    category: 'international',
    keywords: ['united nations', 'un headquarters', 'who headquarters', 'unesco'],
    en: 'The United Nations (UN) was founded in 1945 and is headquartered in New York City, promoting global peace and cooperation. WHO (World Health Organization) is headquartered in Geneva, Switzerland, and UNESCO is based in Paris, France.',
    hiLatn: 'United Nations (UN) 1945 mein bana tha aur iska headquarters New York City mein hai. WHO ka headquarters Geneva (Switzerland) aur UNESCO ka Paris (France) mein hai.',
  },
  {
    id: 'world-solar-system',
    category: 'science_geo',
    keywords: ['solar system', 'planets', 'largest planet', 'red planet', 'closest planet'],
    en: 'Our solar system has 8 planets orbiting the Sun: Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, and Neptune. Jupiter is the largest, Mercury is closest to the Sun, Venus is the hottest, and Mars is known as the Red Planet.',
    hiLatn: 'Hamare solar system mein 8 planets hain: Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus aur Neptune. Sabse bada planet Jupiter hai, Sun ke sabse paas Mercury, sabse garam Venus, aur Mars ko Red Planet kehte hain!',
  },
];

function detectLang(text: string): 'en' | 'hi-Latn' {
  if (
    /\b(kya|hai|hain|kaun|kahan|kaha|kitne|batao|bataiye|ke baare|ki capital|ka capital|rajya|desh|duniya|nadi|bharat|aaj ki|khabar|samachar|bhai|yaar|ji)\b/i.test(
      text
    )
  ) {
    return 'hi-Latn';
  }
  return 'en';
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeTerm(haystack: string, term: string): boolean {
  const clean = term.trim().toLowerCase();
  if (!clean) return false;
  const rx = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(clean)}(?:$|[^a-z0-9])`, 'i');
  return rx.test(haystack);
}

/**
 * Detects requests for current news / Google News / latest headlines in English or Hinglish.
 * Avoids falsely triggering on transactional commerce keywords like order/pricing/refund.
 */
export function detectNewsIntent(rawText: string): NewsIntentResult {
  const text = rawText.trim();
  if (!text) return { isNews: false, query: '', scope: 'india' };
  const lower = text.toLowerCase();

  // Never treat transactional business queries as news searches
  if (/\b(order\s*#?\w+|track order|pricing|refund|upi|payment|invoice|book appointment)\b/i.test(lower)) {
    return { isNews: false, query: '', scope: 'india' };
  }

  const hasNewsSignal =
    /\b(news|headline|headlines|breaking news|google news|current affairs|khabar|khabrein|samachar|taza khabar|taaza khabar|latest update|latest updates|today'?s news|aaj ki news|aaj ki khabar|news update|news share|share news|news link)\b/i.test(
      lower
    );

  if (!hasNewsSignal) {
    return { isNews: false, query: '', scope: 'india' };
  }

  const isWorld = /\b(world|international|global|foreign|duniya|videsh|abroad)\b/i.test(lower);
  const isIndiaExplicit = /\b(india|indian|bharat|desh|national)\b/i.test(lower);

  const cleanedTopic = text
    .replace(
      /\b(please|pls|plz|can you|could you|tell me|show me|give me|find|search|share|send|link|links|article|articles|with|from|google|news|headlines?|breaking|latest|current|affairs|today'?s|today|aaj|ki|ke|ka|ko|khabar|khabrein|samachar|taza|taaza|update|updates|batao|bataiye|dikhao|do|de|bhejo|about|on|for|of|the|in|some|any|me|bhai|yaar|ji)\b/gi,
      ' '
    )
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleanedTopic && !/^(world|international|global|india|indian|bharat)$/i.test(cleanedTopic)) {
    return {
      isNews: true,
      query: cleanedTopic.slice(0, 80),
      scope: 'topic',
    };
  }

  if (isWorld && !isIndiaExplicit) {
    return { isNews: true, query: 'World news', scope: 'world' };
  }

  return { isNews: true, query: 'India news', scope: 'india' };
}

/**
 * Answers common general knowledge questions about India, all 28 Indian states & 8 UTs,
 * international countries & capitals, and geography/science in English or Hinglish.
 */
export function matchGeneralKnowledge(
  rawText: string,
  preferredLang?: string
): GeneralKnowledgeMatch | null {
  const text = rawText.trim();
  if (!text) return null;
  const lower = text.toLowerCase();

  // Leave transactional business prompts alone
  if (/\b(order\s*#?\w+|track order|pricing|price of|refund|upi|payment|qr code|invoice|book appointment|opening hours|plan cost)\b/i.test(lower)) {
    return null;
  }

  // Let live Google News handle explicit news queries
  if (detectNewsIntent(text).isNews) {
    return null;
  }

  const lang: 'en' | 'hi-Latn' =
    preferredLang === 'hi-Latn' || detectLang(text) === 'hi-Latn' ? 'hi-Latn' : 'en';

  const isQuestionOrFactPrompt =
    text.includes('?') ||
    /\b(capital|rajdhani|about|tell me|what is|where is|who is|how many|kitne|kitni|kya hai|kaha hai|kahan hai|batao|bataiye|famous|known for|currency|symbol|fact|facts|info|information|history|overview|ke baare|ki khaasiyat|kis liye)\b/i.test(
      lower
    );

  // 1. Check general curated India / International / Science facts
  for (const fact of GENERAL_FACTS) {
    if (fact.keywords.some((kw) => lower.includes(kw))) {
      return {
        topic: fact.id,
        category: fact.category,
        language: lang,
        reply: lang === 'hi-Latn' ? fact.hiLatn : fact.en,
      };
    }
  }

  // 2. Check all 28 Indian states & 8 union territories
  if (isQuestionOrFactPrompt) {
    const asksCapitalOnly = /\b(capital|rajdhani)\b/i.test(lower);
    for (const st of INDIAN_STATES_AND_UTS) {
      const terms = [st.name, ...(st.aliases || [])];
      const matched = terms.some((t) =>
        t.length <= 2
          ? new RegExp(`(?:^|[^a-z0-9])${escapeRegex(t)}(?:$|[^a-z0-9])`, 'i').test(lower) &&
            /\b(capital|rajdhani|state|about|famous|batao|ki|ka)\b/i.test(lower)
          : containsWholeTerm(lower, t)
      );
      if (!matched) continue;

      const label = st.type === 'ut' ? 'Union Territory' : 'state';
      const nick = st.nickname ? ` (often called "${st.nickname}")` : '';
      if (lang === 'hi-Latn') {
        const reply = asksCapitalOnly
          ? `${st.name} ki capital ${st.capital} hai! Ye ${st.region} mein hai aur ${st.famousFor} ke liye jaana jaata hai.`
          : `${st.name} ${st.region} ka ek khoobsurat ${label === 'state' ? 'state' : 'union territory'} hai${nick}. Iski capital ${st.capital} hai aur ye ${st.famousFor} ke liye famous hai!`;
        return { topic: st.name, category: 'india_state', language: lang, reply };
      }
      const reply = asksCapitalOnly
        ? `The capital of ${st.name} is ${st.capital}. It sits in ${st.region} and is known for ${st.famousFor}.`
        : `${st.name}${nick} is a ${label} in ${st.region} with its capital at ${st.capital}. It is well known for ${st.famousFor}.`;
      return { topic: st.name, category: 'india_state', language: lang, reply };
    }

    // 3. Check international countries & capitals
    for (const c of WORLD_COUNTRIES) {
      const terms = [c.name, ...(c.aliases || [])];
      const matched = terms.some((t) =>
        t.length <= 2
          ? containsWholeTerm(lower, t) && /\b(capital|rajdhani|currency|about|country|famous)\b/i.test(lower)
          : containsWholeTerm(lower, t)
      );
      if (!matched) continue;

      if (lang === 'hi-Latn') {
        const reply = asksCapitalOnly
          ? `${c.name} ki capital ${c.capital} hai! Ye ${c.continent} mein hai aur yahan ki currency ${c.currency} hai.`
          : `${c.name} (${c.continent}) ki capital ${c.capital} hai aur currency ${c.currency}. Ye ${c.famousFor} ke liye famous hai!`;
        return { topic: c.name, category: 'international', language: lang, reply };
      }
      const reply = asksCapitalOnly
        ? `The capital of ${c.name} is ${c.capital}. It is in ${c.continent}, and its currency is the ${c.currency}.`
        : `${c.name} is located in ${c.continent}, with ${c.capital} as its capital and the ${c.currency} as its currency. It is famous for ${c.famousFor}.`;
      return { topic: c.name, category: 'international', language: lang, reply };
    }
  }

  return null;
}
