/**
 * AMC FOODS — catalog data and pricing rules.
 *
 * Single source of truth, shared by the browser (window.AMC_CATALOG)
 * and the Express server (require('./public/js/catalog.js')), so the
 * server can re-price every order instead of trusting client totals.
 */
(function (root, factory) {
  const catalog = factory();
  if (typeof module === 'object' && module.exports) module.exports = catalog;
  else root.AMC_CATALOG = catalog;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const img = (id, w = 800) =>
    `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=80`;

  const CATEGORIES = [
    { id: 'all', label: 'All seafood' },
    { id: 'fish', label: 'Wild fish & fillets' },
    { id: 'shellfish', label: 'Shellfish' },
    { id: 'sashimi', label: 'Sashimi grade' },
    { id: 'smoked', label: 'Smoked & ready to eat' }
  ];

  const products = [
    {
      id: 'prod-sockeye-salmon',
      name: 'Wild Alaskan Sockeye Salmon',
      category: 'fish',
      tag: 'Wild-caught, Bristol Bay',
      badge: 'Wild salmon',
      shortDescription: 'Ruby-red wild salmon with a rich, clean flavour and one of the highest natural omega-3 levels of any salmon.',
      origin: 'Bristol Bay, Alaska',
      harvestMethod: 'Drift-net harvested',
      flashFrozen: 'Frozen at sea within 3 hours at -40°C',
      unit: 'fillets',
      portionSize: '170 g',
      pricePerPortion: 32000,
      variants: [
        { id: 'v1', packCount: 4, totalWeight: '700 g', price: 142000, compareAtPrice: 168000 },
        { id: 'v2', packCount: 8, totalWeight: '1.4 kg', price: 258000, compareAtPrice: 301000 },
        { id: 'v3', packCount: 14, totalWeight: '2.4 kg', price: 430000, compareAtPrice: 516000 }
      ],
      preparationOptions: ['Skin-on portions', 'Skinless portions', 'Thick-cut steaks'],
      nutrition: { calories: 220, protein: '34 g', omega3: 1450, fat: '8 g', sodium: '75 mg' },
      cookingTips: 'Sear skin-side down for 4 minutes until crisp, flip and cook 2 more. Pull it at medium-rare.',
      image: img('photo-1519708227418-c8fd9a32b7a2'),
      boxBuilderEligible: true
    },
    {
      id: 'prod-pacific-halibut',
      name: 'Wild Pacific Halibut',
      category: 'fish',
      tag: 'Wild-caught, Gulf of Alaska',
      badge: 'Mild & flaky',
      shortDescription: 'Sweet, mild white fish with large, tender flakes and a clean finish.',
      origin: 'Gulf of Alaska',
      harvestMethod: 'Hook & line',
      flashFrozen: 'Frozen at sea within 4 hours',
      unit: 'fillets',
      portionSize: '170 g',
      pricePerPortion: 43000,
      variants: [
        { id: 'v1', packCount: 4, totalWeight: '700 g', price: 185000, compareAtPrice: 215000 },
        { id: 'v2', packCount: 8, totalWeight: '1.4 kg', price: 344000, compareAtPrice: 400000 },
        { id: 'v3', packCount: 12, totalWeight: '2 kg', price: 494000, compareAtPrice: 580000 }
      ],
      preparationOptions: ['Skinless centre-cut', 'Skin-on portions'],
      nutrition: { calories: 190, protein: '36 g', omega3: 680, fat: '2.5 g', sodium: '95 mg' },
      cookingTips: 'Pan-roast in foaming butter with smashed garlic, capers and lemon.',
      image: img('photo-1633244092661-4519a1ffc67e'),
      boxBuilderEligible: true
    },
    {
      id: 'prod-sea-scallops',
      name: 'Jumbo Dry-Pack Sea Scallops',
      category: 'shellfish',
      tag: '10–20 count, dry pack',
      badge: 'Dry pack',
      shortDescription: 'Chemical-free “dry” scallops with no added water, so they sear to a deep golden crust.',
      origin: 'Georges Bank, Massachusetts',
      harvestMethod: 'Rotational-area dredge',
      flashFrozen: 'Individually quick-frozen at -40°C',
      unit: 'packs',
      portionSize: '170 g',
      pricePerPortion: 37500,
      variants: [
        { id: 'v1', packCount: 4, totalWeight: '700 g', price: 159000, compareAtPrice: 185000 },
        { id: 'v2', packCount: 8, totalWeight: '1.4 kg', price: 301000, compareAtPrice: 344000 },
        { id: 'v3', packCount: 12, totalWeight: '2 kg', price: 430000, compareAtPrice: 512000 }
      ],
      preparationOptions: ['Dry pack, natural', 'Herb-garlic butter marinade'],
      nutrition: { calories: 160, protein: '30 g', omega3: 420, fat: '1 g', sodium: '260 mg' },
      cookingTips: 'Pat completely dry, then sear in a very hot cast-iron pan for 90 seconds a side.',
      image: img('photo-1587041069967-46182efac1f9'),
      boxBuilderEligible: true
    },
    {
      id: 'prod-wild-gulf-shrimp',
      name: 'Wild Gulf Pink Shrimp',
      category: 'shellfish',
      tag: '16/20 count, easy-peel',
      badge: 'Wild-caught',
      shortDescription: 'Sweet, snappy wild shrimp from the Gulf. Never farmed, no preservatives.',
      origin: 'Gulf of Mexico',
      harvestMethod: 'Wild trawl',
      flashFrozen: 'Frozen on board within 90 minutes',
      unit: 'bags',
      portionSize: '225 g',
      pricePerPortion: 30000,
      variants: [
        { id: 'v1', packCount: 4, totalWeight: '900 g', price: 129000, compareAtPrice: 150000 },
        { id: 'v2', packCount: 8, totalWeight: '1.8 kg', price: 245000, compareAtPrice: 288000 },
        { id: 'v3', packCount: 12, totalWeight: '2.7 kg', price: 344000, compareAtPrice: 417000 }
      ],
      preparationOptions: ['Easy-peel, tail-on', 'Peeled & deveined', 'Shell-on, whole'],
      nutrition: { calories: 140, protein: '28 g', omega3: 320, fat: '1.5 g', sodium: '190 mg' },
      cookingTips: 'Grill on skewers for 2 minutes a side, or sauté with garlic, chilli and olive oil.',
      image: img('photo-1565680018434-b513d5e5fd47'),
      boxBuilderEligible: true
    },
    {
      id: 'prod-ahi-tuna',
      name: 'Sashimi-Grade Yellowfin Tuna',
      category: 'sashimi',
      tag: 'Grade #1, sashimi',
      badge: 'Sashimi grade',
      shortDescription: 'Deep-red tuna steaks with a firm texture. Sear them rare or cube them for poke.',
      origin: 'Central Pacific',
      harvestMethod: 'Handline & pole caught',
      flashFrozen: 'Super-frozen at -24°C',
      unit: 'steaks',
      portionSize: '170 g',
      pricePerPortion: 36500,
      variants: [
        { id: 'v1', packCount: 4, totalWeight: '700 g', price: 155000, compareAtPrice: 181000 },
        { id: 'v2', packCount: 8, totalWeight: '1.4 kg', price: 292000, compareAtPrice: 340000 },
        { id: 'v3', packCount: 12, totalWeight: '2 kg', price: 417000, compareAtPrice: 494000 }
      ],
      preparationOptions: ['Thick-cut steaks', 'Poke cubes', 'Saku block'],
      nutrition: { calories: 180, protein: '38 g', omega3: 890, fat: '1.2 g', sodium: '60 mg' },
      cookingTips: 'Sear in smoking-hot sesame oil for 45–60 seconds a side. Keep the centre cool and red.',
      image: img('photo-1501595091296-3aa970afb3ff'),
      boxBuilderEligible: true
    },
    {
      id: 'prod-chilean-seabass',
      name: 'Patagonian Toothfish (Chilean Sea Bass)',
      category: 'fish',
      tag: 'Wild, sub-Antarctic',
      badge: 'Luxury catch',
      shortDescription: 'Snow-white fillets with a rich, buttery flake that stays moist even if you overcook it a little.',
      origin: 'Heard Island, Southern Ocean',
      harvestMethod: 'Demersal longline',
      flashFrozen: 'Frozen within 2 hours at -7°C',
      unit: 'fillets',
      portionSize: '200 g',
      pricePerPortion: 64500,
      variants: [
        { id: 'v1', packCount: 4, totalWeight: '800 g', price: 279000, compareAtPrice: 322000 },
        { id: 'v2', packCount: 8, totalWeight: '1.6 kg', price: 537000, compareAtPrice: 628000 },
        { id: 'v3', packCount: 12, totalWeight: '2.4 kg', price: 774000, compareAtPrice: 907000 }
      ],
      preparationOptions: ['Skin-on centre cut', 'Skinless portions'],
      nutrition: { calories: 280, protein: '32 g', omega3: 2100, fat: '16 g', sodium: '85 mg' },
      cookingTips: 'Brush with white miso glaze and broil for 8 minutes until blistered.',
      image: img('photo-1793195546031-acdb50f31457'),
      boxBuilderEligible: true
    },
    {
      id: 'prod-maine-lobster-tails',
      name: 'Cold-Water Maine Lobster Tails',
      category: 'shellfish',
      tag: 'Wild, North Atlantic',
      badge: 'Cold water',
      shortDescription: 'Sweet, firm tail meat from cold Atlantic water, trapped by Maine lobstermen.',
      origin: 'Casco Bay, Maine',
      harvestMethod: 'Trap & pot',
      flashFrozen: 'Frozen in a cryogenic nitrogen bath',
      unit: 'tails',
      portionSize: '140–170 g tail',
      pricePerPortion: 58000,
      variants: [
        { id: 'v1', packCount: 4, totalWeight: '700 g', price: 254000, compareAtPrice: 297000 },
        { id: 'v2', packCount: 8, totalWeight: '1.4 kg', price: 486000, compareAtPrice: 559000 },
        { id: 'v3', packCount: 12, totalWeight: '2 kg', price: 688000, compareAtPrice: 817000 }
      ],
      preparationOptions: ['Butterflied', 'Whole raw tail, shell-on'],
      nutrition: { calories: 130, protein: '27 g', omega3: 210, fat: '1 g', sodium: '380 mg' },
      cookingTips: 'Butterfly the shell, lift the meat on top, brush with garlic butter and broil for 7 minutes.',
      image: img('photo-1775204109618-3fd68eb8f2a6'),
      boxBuilderEligible: true
    },
    {
      id: 'prod-king-crab-legs',
      name: 'Red King Crab Legs',
      category: 'shellfish',
      tag: 'Bering Sea, 6/9 count',
      badge: 'Pre-cooked',
      shortDescription: 'Giant legs packed with sweet king crab meat. Steamed at harvest, ready in minutes.',
      origin: 'Bering Sea, Alaska',
      harvestMethod: 'Pot harvested',
      flashFrozen: 'Glazed and frozen at sea',
      unit: 'packs',
      portionSize: '450 g legs & claws',
      pricePerPortion: 107500,
      variants: [
        { id: 'v1', packCount: 2, totalWeight: '900 g', price: 430000, compareAtPrice: 516000 },
        { id: 'v2', packCount: 4, totalWeight: '1.8 kg', price: 817000, compareAtPrice: 989000 },
        { id: 'v3', packCount: 6, totalWeight: '2.7 kg', price: 1182000, compareAtPrice: 1419000 }
      ],
      preparationOptions: ['Score-cut legs & claws', 'Whole legs'],
      nutrition: { calories: 130, protein: '26 g', omega3: 610, fat: '2 g', sodium: '910 mg' },
      cookingTips: 'Steam over salted boiling water for 5 minutes. Serve with warm clarified butter.',
      image: img('photo-1767252740441-44dfe6da44ec'),
      boxBuilderEligible: false
    },
    {
      id: 'prod-wild-cod',
      name: 'Wild Alaskan Pacific Cod',
      category: 'fish',
      tag: 'Wild-caught, longline',
      badge: 'Everyday value',
      shortDescription: 'Firm, thick white flakes with a gentle taste. High protein, naturally lean.',
      origin: 'Aleutian Islands, Alaska',
      harvestMethod: 'Longline hook caught',
      flashFrozen: 'Frozen on board within 3 hours',
      unit: 'fillets',
      portionSize: '170 g',
      pricePerPortion: 26000,
      variants: [
        { id: 'v1', packCount: 4, totalWeight: '700 g', price: 107000, compareAtPrice: 129000 },
        { id: 'v2', packCount: 8, totalWeight: '1.4 kg', price: 206000, compareAtPrice: 245000 },
        { id: 'v3', packCount: 14, totalWeight: '2.4 kg', price: 344000, compareAtPrice: 408000 }
      ],
      preparationOptions: ['Skinless portions', 'Skin-on portions'],
      nutrition: { calories: 150, protein: '32 g', omega3: 290, fat: '1 g', sodium: '115 mg' },
      cookingTips: 'Bake at 204°C under herbed breadcrumbs and butter for 12–14 minutes.',
      image: img('photo-1792460238721-fc771a66c560'),
      boxBuilderEligible: true
    },
    {
      id: 'prod-wild-king-salmon',
      name: 'Copper River King Salmon',
      category: 'fish',
      tag: 'Wild Chinook, Copper River',
      badge: 'Limited season',
      shortDescription: 'The richest wild salmon there is: dense marbling and a velvety texture.',
      origin: 'Copper River, Alaska',
      harvestMethod: 'Spring drift-net fishery',
      flashFrozen: 'Frozen within 2 hours of landing',
      unit: 'fillets',
      portionSize: '170 g',
      pricePerPortion: 69000,
      variants: [
        { id: 'v1', packCount: 4, totalWeight: '700 g', price: 301000, compareAtPrice: 344000 },
        { id: 'v2', packCount: 8, totalWeight: '1.4 kg', price: 580000, compareAtPrice: 688000 },
        { id: 'v3', packCount: 12, totalWeight: '2 kg', price: 838000, compareAtPrice: 989000 }
      ],
      preparationOptions: ['Skin-on portions', 'Skinless centre-cut'],
      nutrition: { calories: 290, protein: '34 g', omega3: 2200, fat: '16 g', sodium: '70 mg' },
      cookingTips: 'Grill gently on a soaked cedar plank and keep the centre medium-rare.',
      image: img('photo-1499125562588-29fb8a56b5d5'),
      boxBuilderEligible: true
    },
    {
      id: 'prod-black-cod',
      name: 'Wild Alaskan Black Cod (Sablefish)',
      category: 'fish',
      tag: 'Deep-water, wild',
      badge: 'Rich & buttery',
      shortDescription: 'Also called butterfish: silky, rich and brilliant with a miso marinade.',
      origin: 'Gulf of Alaska',
      harvestMethod: 'Deep-water longline',
      flashFrozen: 'Frozen at sea at -40°C',
      unit: 'fillets',
      portionSize: '170 g',
      pricePerPortion: 48500,
      variants: [
        { id: 'v1', packCount: 4, totalWeight: '700 g', price: 215000, compareAtPrice: 254000 },
        { id: 'v2', packCount: 8, totalWeight: '1.4 kg', price: 408000, compareAtPrice: 486000 },
        { id: 'v3', packCount: 12, totalWeight: '2 kg', price: 602000, compareAtPrice: 714000 }
      ],
      preparationOptions: ['Skin-on portions', 'Skinless portions'],
      nutrition: { calories: 250, protein: '29 g', omega3: 1800, fat: '15 g', sodium: '80 mg' },
      cookingTips: 'Marinate in sake, mirin and white miso for 24–48 hours, then broil until blistered.',
      image: img('photo-1644784643137-b9073dd262f6'),
      boxBuilderEligible: true
    },
    {
      id: 'prod-smoked-salmon',
      name: 'Cold-Smoked Wild Sockeye',
      category: 'smoked',
      tag: 'Applewood smoked',
      badge: 'Ready to eat',
      shortDescription: 'Sea-salt cured and cold-smoked over applewood, then sliced paper-thin.',
      origin: 'Petersburg, Alaska',
      harvestMethod: 'Wild Alaskan harvest',
      flashFrozen: 'Vacuum-sealed and chilled straight after smoking',
      unit: 'packs',
      portionSize: '115 g pack',
      pricePerPortion: 38500,
      variants: [
        { id: 'v1', packCount: 3, totalWeight: '340 g', price: 120000, compareAtPrice: 142000 },
        { id: 'v2', packCount: 6, totalWeight: '680 g', price: 228000, compareAtPrice: 271000 },
        { id: 'v3', packCount: 10, totalWeight: '1135 g', price: 365000, compareAtPrice: 430000 }
      ],
      preparationOptions: ['Sliced', 'Whole cured side'],
      nutrition: { calories: 160, protein: '26 g', omega3: 1200, fat: '5 g', sodium: '580 mg' },
      cookingTips: 'Ready to eat. Serve with cream cheese, capers and dill on rye.',
      image: img('photo-1763062550082-2c9f94096abb'),
      boxBuilderEligible: true
    }
  ];

  const curatedBoxes = [
    {
      id: 'box-wild-salmon',
      name: 'Wild Salmon Showcase',
      badge: 'Signature',
      portions: 14,
      price: 473000,
      compareAtPrice: 580000,
      subscribePrice: 426000,
      image: img('photo-1519708227418-c8fd9a32b7a2'),
      items: ['6 × Sockeye salmon, 170 g', '4 × Copper River king salmon, 170 g', '4 × Smoked sockeye, 115 g']
    },
    {
      id: 'box-shellfish-feast',
      name: 'Shellfish & Lobster Feast',
      badge: 'Celebration',
      portions: 12,
      price: 602000,
      compareAtPrice: 731000,
      subscribePrice: 542000,
      image: img('photo-1615141982883-c7ad0e69fd62'),
      items: ['4 × Maine lobster tails', '4 × Dry-pack sea scallops', '4 × Wild Gulf shrimp']
    },
    {
      id: 'box-omega3',
      name: 'Omega-3 Power Box',
      badge: 'Omega-3 rich',
      portions: 14,
      price: 494000,
      compareAtPrice: 602000,
      subscribePrice: 445000,
      image: img('photo-1559058789-672da06263d8'),
      items: ['6 × Sockeye salmon', '4 × Sablefish (black cod)', '4 × Yellowfin tuna steaks']
    },
    {
      id: 'box-white-fish',
      name: 'Pacific White Fish Medley',
      badge: 'Lean protein',
      portions: 14,
      price: 430000,
      compareAtPrice: 516000,
      subscribePrice: 387000,
      image: img('photo-1633244092661-4519a1ffc67e'),
      items: ['6 × Pacific halibut, 170 g', '4 × Pacific cod, 170 g', '4 × Chilean sea bass, 200 g']
    }
  ];

  const addons = [
    { id: 'addon-herb-butter', name: 'Lemon herb finishing butter', size: '100 g roll', price: 30000, image: img('photo-1589985270826-4b7bb135bc9d', 200) },
    { id: 'addon-cedar-planks', name: 'Cedar grilling planks', size: '2 × 30 cm', price: 43000, image: img('photo-1499125562588-29fb8a56b5d5', 200) },
    { id: 'addon-citrus-rub', name: 'Citrus & dill seafood rub', size: '115 g tin', price: 26000, image: img('photo-1596040033229-a9821ebd058d', 200) },
    { id: 'addon-cocktail-shrimp', name: 'Cooked cocktail shrimp', size: '225 g, ~12 shrimp', price: 64000, image: img('photo-1565680018434-b513d5e5fd47', 200) }
  ];

  const origins = [
    {
      id: 'bristol-bay',
      name: 'Bristol Bay, Alaska',
      species: 'Sockeye salmon',
      harvestMethod: 'Drift net',
      season: 'June – August',
      water: 'Glacial rivers, North Pacific',
      description: 'Glacial rivers that feed the largest wild sockeye run in the world.',
      image: img('photo-1519708227418-c8fd9a32b7a2', 600)
    },
    {
      id: 'gulf-of-alaska',
      name: 'Gulf of Alaska',
      species: 'Halibut & black cod',
      harvestMethod: 'Hook & line longline',
      season: 'March – November',
      water: 'Deep, cold sub-Arctic water',
      description: 'Cold, deep water that produces firm, sweet white fish.',
      image: img('photo-1633244092661-4519a1ffc67e', 600)
    },
    {
      id: 'casco-bay',
      name: 'Casco Bay, Maine',
      species: 'Cold-water lobster',
      harvestMethod: 'Traps & pots',
      season: 'Year round, peak in autumn',
      water: 'Cold North Atlantic tides',
      description: 'Rocky shoals and cold Atlantic tides make for tender, sweet tail meat.',
      image: img('photo-1775204109618-3fd68eb8f2a6', 600)
    },
    {
      id: 'georges-bank',
      name: 'Georges Bank, Massachusetts',
      species: 'Sea scallops',
      harvestMethod: 'Rotational-area dredge',
      season: 'May – October',
      water: 'Offshore Atlantic bank',
      description: 'Rich tidal currents grow thick, sweet scallops. Packed dry, with no added water or phosphates.',
      image: img('photo-1587041069967-46182efac1f9', 600)
    }
  ];

  const coldChain = [
    { title: 'Harvested in season', text: 'Fish and shellfish come from named wild fisheries, caught when they are at their best.' },
    { title: 'Frozen at -40°C', text: 'Portions are flash-frozen within hours of harvest, so ice crystals stay small and texture holds.' },
    { title: 'Packed on dry ice', text: 'Each order travels in an insulated cooler with dry ice, Monday to Saturday.' },
    { title: 'Arrives frozen', text: 'If anything arrives thawed, send a photo within 24 hours and we replace it or refund you.' }
  ];

  const recipes = [
    {
      id: 'rec-halibut',
      title: 'Pan-seared halibut with lemon-caper butter',
      time: '18 min',
      difficulty: 'Easy',
      servings: 2,
      productId: 'prod-pacific-halibut',
      image: img('photo-1793195546031-acdb50f31457', 600),
      description: 'A golden crust, tender flakes, and a pan sauce of butter, capers and lemon.',
      ingredients: [
        '2 × 170 g halibut portions, thawed and patted dry',
        '2 tbsp high-heat oil',
        '3 tbsp unsalted butter',
        '2 tbsp capers, drained',
        '2 cloves garlic, smashed',
        'Juice of ½ lemon',
        '1 tbsp chopped parsley',
        'Salt and black pepper'
      ],
      steps: [
        'Season the halibut on both sides with salt and pepper.',
        'Heat the oil in a heavy pan over medium-high heat until it shimmers.',
        'Lay the fillets in and sear, without moving them, for 4 minutes until golden.',
        'Flip. Add the butter, garlic and capers, tilt the pan and spoon the foaming butter over the fish for 3–4 minutes.',
        'Take off the heat, squeeze over the lemon, scatter the parsley and serve with the pan juices.'
      ]
    },
    {
      id: 'rec-cedar-salmon',
      title: 'Cedar-plank sockeye with maple-Dijon glaze',
      time: '30 min',
      difficulty: 'Easy',
      servings: 4,
      productId: 'prod-sockeye-salmon',
      image: img('photo-1559058789-672da06263d8', 600),
      description: 'A sweet, tangy glaze caramelised over gentle cedar smoke.',
      ingredients: [
        '4 × 170 g sockeye fillets',
        '1 cedar plank, soaked in water for 1 hour',
        '2 tbsp maple syrup',
        '1 tbsp wholegrain Dijon mustard',
        '1 tbsp soy sauce or tamari',
        '1 clove garlic, minced',
        'Dill and lemon slices to serve'
      ],
      steps: [
        'Heat the grill to medium-high, about 191–204°C.',
        'Whisk the maple syrup, mustard, soy sauce and garlic together.',
        'Put the soaked plank on the grill for 3 minutes until it starts to crackle and smoke.',
        'Turn the plank over and lay the salmon on it, skin side down.',
        'Brush with the glaze, close the lid and cook for 12–14 minutes, until the centre reaches 52–54°C. Finish with dill and lemon.'
      ]
    },
    {
      id: 'rec-scallops',
      title: 'Seared scallops in garlic ghee',
      time: '12 min',
      difficulty: 'Medium',
      servings: 2,
      productId: 'prod-sea-scallops',
      image: img('photo-1587041069967-46182efac1f9', 600),
      description: 'Restaurant-style sear in a hot cast-iron pan. Sweet and tender inside.',
      ingredients: [
        '8–10 dry-pack sea scallops',
        '1½ tbsp ghee or grapeseed oil',
        '2 tbsp unsalted butter',
        '1 small shallot, minced',
        '1 sprig thyme',
        'Salt, pepper and flaky salt to finish'
      ],
      steps: [
        'Pull off the small side muscle. Lay the scallops between paper towels in the fridge for 20 minutes to dry.',
        'Season just before cooking.',
        'Heat a cast-iron pan over high heat until very hot, then add the ghee.',
        'Add the scallops with space between them and sear, without moving, for 2 minutes until deeply browned.',
        'Flip, add the butter, shallot and thyme and baste for 60–90 seconds. Serve straight away.'
      ]
    },
    {
      id: 'rec-poke',
      title: 'Sesame-ginger ahi poke bowl',
      time: '15 min',
      difficulty: 'Easy',
      servings: 2,
      productId: 'prod-ahi-tuna',
      image: img('photo-1501595091296-3aa970afb3ff', 600),
      description: 'Cubed tuna with sesame oil, tamari, sweet onion and avocado over warm rice.',
      ingredients: [
        '2 × 170 g sashimi-grade tuna steaks',
        '2 tbsp tamari or low-sodium soy sauce',
        '1 tsp toasted sesame oil',
        '1 tsp sriracha or chilli crisp',
        '2 spring onions, thinly sliced',
        '¼ cup thinly sliced sweet onion',
        '1 tsp sesame seeds',
        'Rice, avocado, edamame and pickled ginger to serve'
      ],
      steps: [
        'Thaw the tuna in its packaging in the fridge, then pat dry.',
        'Cut into 2 cm cubes with a sharp, non-serrated knife.',
        'Whisk the tamari, sesame oil and sriracha in a bowl.',
        'Fold in the tuna, spring onions and sweet onion. Chill for 10 minutes.',
        'Spoon over warm rice and top with avocado, edamame and sesame seeds.'
      ]
    }
  ];

  // ── Pricing rules ──────────────────────────────────────────────────────────
  // All amounts are Ugandan shillings (UGX), which have no minor unit.
  const CURRENCY = 'UGX';
  const FREE_SHIPPING_THRESHOLD = 400000;
  const BOX_SIZES = [6, 12];
  const BOX_MIN_PRICE = 300000;

  /**
   * Delivery zones. Uganda has no postcodes, so delivery is priced by zone.
   * Orders are dispatched Monday to Saturday; transitDays counts days after dispatch.
   */
  const DELIVERY_ZONES = [
    { id: 'kampala', label: 'Kampala', short: 'Kampala', fee: 10000, transitDays: 0, carrier: 'AMC Foods cold delivery' },
    { id: 'greater-kampala', label: 'Wakiso, Entebbe or Mukono', short: 'Wakiso/Entebbe/Mukono', fee: 15000, transitDays: 0, carrier: 'AMC Foods cold delivery' },
    { id: 'upcountry', label: 'Other towns in Uganda', short: 'Upcountry', fee: 35000, transitDays: 1, carrier: 'Chilled courier' }
  ];
  const DISPATCH_DAYS = [1, 2, 3, 4, 5, 6]; // Monday–Saturday
  const findZone = (id) => DELIVERY_ZONES.find((z) => z.id === id) || null;
  // Fee shown before the customer picks a zone (the cheapest).
  const SHIPPING_FEE = DELIVERY_ZONES[0].fee;
  const BOX_BUNDLE_DISCOUNT = 0.05;
  const SUBSCRIBE_DISCOUNT = 0.1;

  /**
   * Built-in promo codes. When the server is running, active codes come from
   * the promo_codes table instead (quote()'s options.promos); these are the
   * fallback for static hosting. A promo is { label, percent } or
   * { label, amount } (UGX off) or { label, freeShipping }, plus an optional
   * minSubtotal in UGX.
   */
  const PROMOS = {
    AMC10: { label: 'AMC10 · 10% off', percent: 10 },
    AMC15: { label: 'AMC15 · 15% off', percent: 15 },
    FREESHIP: { label: 'FREESHIP · free delivery', freeShipping: true }
  };

  // UGX is quoted in whole shillings.
  const round2 = (n) => Math.round(n);
  const findProduct = (id) => products.find((p) => p.id === id) || null;

  // Catalog defaults, so availability can be re-applied from scratch.
  for (const p of products) p.boxBuilderDefault = p.boxBuilderEligible;

  /**
   * Apply stock and availability set in the admin (GET /api/stock):
   *   { [productId]: { inStock, boxEligible, soldOutVariants: [variantId] } }
   * A product is sold out when inStock is false or every variant is sold out.
   * Sold-out products and variants cannot be priced, so they cannot be ordered.
   */
  function applyAvailability(map) {
    const m = map && typeof map === 'object' ? map : {};
    for (const p of products) {
      const a = m[p.id] || {};
      const soldOut = new Set(Array.isArray(a.soldOutVariants) ? a.soldOutVariants : []);
      for (const v of p.variants) v.soldOut = soldOut.has(v.id);
      p.soldOut = a.inStock === false || p.variants.every((v) => v.soldOut);
      p.boxBuilderEligible = !p.soldOut && (typeof a.boxEligible === 'boolean' ? a.boxEligible : p.boxBuilderDefault);
    }
  }

  function customBoxPrice(portions, subscribe) {
    let raw = 0;
    for (const [id, qty] of Object.entries(portions || {})) {
      const p = findProduct(id);
      if (p && p.boxBuilderEligible && qty > 0) raw += p.pricePerPortion * qty;
    }
    let price = Math.max(raw * (1 - BOX_BUNDLE_DISCOUNT), BOX_MIN_PRICE);
    if (subscribe) price *= 1 - SUBSCRIBE_DISCOUNT;
    return round2(price);
  }

  /**
   * Price one cart line from its description. Returns null when the line
   * does not describe something we sell. Never trusts a client-sent price.
   *   { type: 'product', id, variantId, prep, qty }
   *   { type: 'box',     id, subscribe, qty }
   *   { type: 'addon',   id, qty }
   *   { type: 'custom',  size, subscribe, portions: { productId: count }, qty }
   */
  function priceLine(line) {
    if (!line || typeof line !== 'object') return null;
    const qty = Number.isInteger(line.qty) && line.qty > 0 && line.qty <= 50 ? line.qty : null;
    if (!qty) return null;

    if (line.type === 'product') {
      const p = findProduct(line.id);
      const v = p && p.variants.find((x) => x.id === line.variantId);
      if (!v || p.soldOut || v.soldOut) return null;
      const prep = p.preparationOptions.includes(line.prep) ? line.prep : p.preparationOptions[0];
      return {
        type: 'product',
        id: p.id,
        variantId: v.id,
        name: p.name,
        detail: `${v.packCount} ${p.unit} · ${v.totalWeight} · ${prep}`,
        image: p.image,
        unitPrice: v.price,
        qty
      };
    }
    if (line.type === 'box') {
      const b = curatedBoxes.find((x) => x.id === line.id);
      if (!b) return null;
      return {
        type: 'box',
        id: b.id,
        subscribe: !!line.subscribe,
        portions: b.portions,
        name: b.name,
        detail: `${b.portions} portions · ${line.subscribe ? 'Subscription, every 2 weeks' : 'One-time'}`,
        image: b.image,
        unitPrice: line.subscribe ? b.subscribePrice : b.price,
        qty
      };
    }
    if (line.type === 'addon') {
      const a = addons.find((x) => x.id === line.id);
      if (!a) return null;
      return { type: 'addon', id: a.id, name: a.name, detail: a.size, image: a.image, unitPrice: a.price, qty };
    }
    if (line.type === 'custom') {
      if (!BOX_SIZES.includes(line.size) || !line.portions || typeof line.portions !== 'object') return null;
      let count = 0;
      const parts = [];
      const picked = {};
      for (const [id, n] of Object.entries(line.portions)) {
        const p = findProduct(id);
        if (!p || !p.boxBuilderEligible || !Number.isInteger(n) || n < 0) return null;
        if (n > 0) {
          count += n;
          picked[id] = n;
          parts.push(`${n} × ${p.name}`);
        }
      }
      if (count !== line.size) return null;
      return {
        type: 'custom',
        size: line.size,
        subscribe: !!line.subscribe,
        portions: picked,
        name: `Custom ${line.size}-portion box`,
        detail: `${line.subscribe ? 'Subscription, every 2 weeks' : 'One-time'} · ${parts.join(', ')}`,
        image: products[0].image,
        unitPrice: customBoxPrice(line.portions, !!line.subscribe),
        qty
      };
    }
    return null;
  }

  /**
   * Price a whole cart. Unknown lines are dropped and reported.
   * zoneId picks the delivery fee; without one the lowest fee is shown.
   * options.promos replaces the built-in PROMOS (active codes from the database).
   * A code under its minSubtotal is not applied and is reported in promoError.
   */
  function quote(lines, promoCode, zoneId, options) {
    const priced = [];
    const rejected = [];
    for (const line of Array.isArray(lines) ? lines : []) {
      const p = priceLine(line);
      if (p) priced.push({ ...p, lineTotal: round2(p.unitPrice * p.qty) });
      else rejected.push(line);
    }
    const subtotal = round2(priced.reduce((s, l) => s + l.lineTotal, 0));
    const code = typeof promoCode === 'string' ? promoCode.trim().toUpperCase() : '';
    const promos = options && options.promos && typeof options.promos === 'object' ? options.promos : PROMOS;
    let promo = (code && Object.prototype.hasOwnProperty.call(promos, code) && promos[code]) || null;
    let promoError = null;
    if (promo && promo.minSubtotal && subtotal < promo.minSubtotal) {
      promoError = { code, minSubtotal: promo.minSubtotal };
      promo = null;
    }
    let discount = 0;
    if (promo && promo.percent) discount = round2((subtotal * promo.percent) / 100);
    else if (promo && promo.amount) discount = round2(Math.min(promo.amount, subtotal));
    const qualifiesFree = subtotal >= FREE_SHIPPING_THRESHOLD || (promo && promo.freeShipping);
    const zone = findZone(zoneId);
    const fee = zone ? zone.fee : SHIPPING_FEE;
    const shipping = subtotal === 0 || qualifiesFree ? 0 : fee;
    const total = round2(Math.max(0, subtotal - discount + shipping));
    return {
      lines: priced,
      rejected,
      currency: CURRENCY,
      zone: zone ? zone.id : null,
      promo: promo ? { code, ...promo } : null,
      promoError,
      subtotal,
      discount,
      shipping,
      total,
      toFreeShipping: round2(Math.max(0, FREE_SHIPPING_THRESHOLD - subtotal))
    };
  }

  /**
   * Delivery estimate for a zone. Orders dispatch on the next dispatch day
   * (Mon–Sat), then take the zone's transit days.
   */
  function estimateDelivery(zoneId, now) {
    const zone = findZone(String(zoneId || '').trim());
    if (!zone) return null;
    const date = new Date(now || Date.now());
    do {
      date.setDate(date.getDate() + 1);
    } while (!DISPATCH_DAYS.includes(date.getDay()));
    for (let i = 0; i < zone.transitDays; i++) {
      do {
        date.setDate(date.getDate() + 1);
      } while (date.getDay() === 0); // no deliveries on Sunday
    }
    return {
      zone: zone.id,
      zoneLabel: zone.label,
      fee: zone.fee,
      transitDays: zone.transitDays,
      carrier: zone.carrier,
      date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
      label: date.toLocaleDateString('en-UG', { weekday: 'long', day: 'numeric', month: 'short' })
    };
  }

  /** Ugandan mobile number → +2567XXXXXXXX, or null if it isn't one. */
  function normalizePhone(input) {
    const digits = String(input || '').replace(/[\s()-]/g, '');
    const m = digits.match(/^(?:\+?256|0)(7\d{8})$/);
    return m ? `+256${m[1]}` : null;
  }

  /** For display: +256 7XX XXX XXX (anything else is returned as it was). */
  function formatPhone(input) {
    const n = normalizePhone(input);
    return n ? `+256 ${n.slice(4, 7)} ${n.slice(7, 10)} ${n.slice(10)}` : String(input || '');
  }

  return {
    CATEGORIES,
    products,
    curatedBoxes,
    addons,
    origins,
    coldChain,
    recipes,
    PROMOS,
    CURRENCY,
    FREE_SHIPPING_THRESHOLD,
    SHIPPING_FEE,
    DELIVERY_ZONES,
    DISPATCH_DAYS,
    findZone,
    normalizePhone,
    formatPhone,
    BOX_SIZES,
    BOX_MIN_PRICE,
    BOX_BUNDLE_DISCOUNT,
    SUBSCRIBE_DISCOUNT,
    findProduct,
    applyAvailability,
    customBoxPrice,
    priceLine,
    quote,
    estimateDelivery
  };
});
