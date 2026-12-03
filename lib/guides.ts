// Organic-SEO content hub. Each guide is a server-rendered article targeting a
// real fitness search query, with an internal link into the matching Felcin
// feature. Pages live at /guides and /guides/<slug>, are listed in sitemap.ts,
// and emit Article + BreadcrumbList structured data.
//
// To add a guide: append an entry here. It is picked up by the hub, the article
// route (generateStaticParams), and the sitemap automatically.

export type GuideBlock =
  | { h: string } // section heading (<h2>)
  | { p: string } // paragraph
  | { list: string[] }; // bullet list

export interface Guide {
  slug: string;
  title: string; // <title> + <h1>
  /** ~150-char meta description / search snippet. */
  description: string;
  keywords: string[];
  /** ISO date, used for article:published_time and sitemap lastModified. */
  published: string;
  updated: string;
  /** One-line hook shown on the hub card. */
  excerpt: string;
  /** Approx read time label, e.g. "4 min read". */
  readTime: string;
  body: GuideBlock[];
  /** CTA shown at the foot of the article. */
  cta: { label: string; href: string };
}

export const GUIDES: Guide[] = [
  {
    slug: "how-to-build-a-workout-streak",
    title: "How to Build a Workout Streak (and Actually Keep It Going)",
    description:
      "A simple, science-backed way to build a workout streak that sticks — start tiny, make it visible, and never miss twice. Track your streak free on Felcin.",
    keywords: ["workout streak", "how to build a workout habit", "exercise consistency", "fitness streak", "stay consistent working out"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "Consistency beats intensity. Here's how to build a workout streak you can actually keep.",
    readTime: "4 min read",
    body: [
      { p: "The hardest part of fitness isn't the workout — it's showing up again tomorrow. A streak turns that daily decision into momentum: once you've got a chain going, you don't want to break it. Here's how to build one that lasts." },
      { h: "Start embarrassingly small" },
      { p: "Most streaks die because the daily target is too big. A 60-minute session is easy to skip on a bad day. A 10-minute one isn't. Set a minimum so low you can hit it even when you're tired, traveling, or busy — a short walk, a set of push-ups, a quick stretch. On good days you'll do more. On bad days you keep the chain alive." },
      { h: "Make the streak visible" },
      { p: "A habit you can see is a habit you keep. The reason streak counters work is simple loss aversion: watching a 14-day streak reset to zero hurts, so you find a way to show up. Put the number somewhere you look every day." },
      { p: "On Felcin your workout streak updates automatically every time you log a session, and it shows right on your profile and home banner — so the number is always in front of you." },
      { h: "Never miss twice" },
      { p: "You will miss a day eventually — life happens. The rule that separates people who keep streaks from people who don't is this: never miss twice in a row. One missed day is a blip. Two is the start of a new (bad) habit. If you skip Monday, Tuesday is non-negotiable." },
      { h: "Train where other people can see you" },
      { p: "Accountability is a cheat code. When your friends and the people you follow can see that you trained today, you're far more likely to do it. That's the whole idea behind training on a social platform instead of a silent spreadsheet." },
      { list: [
        "Follow a few people who train the way you want to.",
        "Log your session so it counts toward your streak.",
        "Join a challenge when you need an extra push.",
      ] },
      { h: "Protect the chain" },
      { p: "Pick a backup workout for days when your plan falls apart, decide in advance what counts as a valid day, and don't let perfect be the enemy of done. A messy 10-minute workout keeps the streak; a perfect workout you skipped does not." },
    ],
    cta: { label: "Start your streak on Felcin — free", href: "/login" },
  },
  {
    slug: "how-to-start-running",
    title: "How to Start Running: A Beginner's Guide to Your First Mile",
    description:
      "New to running? This beginner's guide covers pacing, the run-walk method, and how to track your runs with GPS so you can see real progress week to week.",
    keywords: ["how to start running", "running for beginners", "beginner running guide", "run walk method", "track runs gps"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "From the couch to your first mile — pacing, the run-walk method, and tracking progress.",
    readTime: "5 min read",
    body: [
      { p: "Running is the most accessible sport there is: no gym, no equipment, just you and a pair of shoes. But most beginners quit in the first two weeks because they go too hard, too fast. Here's how to start running in a way that actually sticks." },
      { h: "Go slower than feels natural" },
      { p: "The number one beginner mistake is running too fast. You should be able to hold a conversation while you run. If you're gasping, slow down — even to a pace that feels almost silly. Easy running builds the aerobic base that lets you run farther, and it keeps the experience enjoyable instead of punishing." },
      { h: "Use the run-walk method" },
      { p: "You don't have to run the whole time. The run-walk method — alternating short runs with walking breaks — is how most successful beginners build up. A simple starting point:" },
      { list: [
        "Week 1: run 1 minute, walk 2 minutes. Repeat 6–8 times.",
        "Week 2–3: run 2 minutes, walk 1 minute.",
        "Week 4+: run 5 minutes, walk 1 minute, and stretch the running intervals from there.",
      ] },
      { p: "Within a month or two, most people can run 20–30 minutes continuously using this approach." },
      { h: "Track your runs so you can see progress" },
      { p: "Motivation comes from seeing that you're improving — and you can't see it if you don't measure it. Tracking your distance, pace, and route with GPS turns a vague \"I think I'm getting fitter\" into a clear line going up and to the right." },
      { p: "Felcin's GPS run tracker records your route, distance, and pace, then saves it to your profile so you can compare this week to last. Watching your easy pace drop while your effort stays the same is the clearest proof that running is working." },
      { h: "Build the habit before you build the mileage" },
      { p: "For the first month, the goal is consistency, not distance. Three short runs a week that you actually do beats an ambitious five-day plan you abandon. Once running is a habit, adding distance is easy. A workout streak and a few people cheering you on make showing up far easier." },
      { h: "Take care of the basics" },
      { p: "Get shoes that fit (a running store can help), warm up with a brisk walk, and give yourself rest days — soreness is normal, sharp pain is not. Progress happens during recovery, not just during the run." },
    ],
    cta: { label: "Track your first run on Felcin", href: "/login" },
  },
  {
    slug: "how-to-track-your-workouts",
    title: "How to Track Your Workouts (and Why It Changes Everything)",
    description:
      "Logging your workouts is the single highest-leverage fitness habit. Learn what to track, how to do it without friction, and how it drives progressive overload.",
    keywords: ["how to track workouts", "workout log", "workout tracker", "progressive overload", "fitness journal"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "The single highest-leverage fitness habit — what to log, and why it drives results.",
    readTime: "4 min read",
    body: [
      { p: "Ask any experienced lifter or runner what they'd tell their beginner self, and \"track your workouts\" comes up every time. It's the quiet habit behind almost everyone who makes real progress — and it takes about 30 seconds a session." },
      { h: "Why tracking works" },
      { p: "Your memory lies. You think you lifted the same weight last week, but you didn't — and without a record, you have no way to apply progressive overload, the principle that drives nearly all physical adaptation. Tracking turns training from guesswork into a plan: do a little more than last time, and keep the proof." },
      { h: "What to actually track" },
      { p: "You don't need to log everything. For most people, a few numbers per session are enough:" },
      { list: [
        "For lifting: the exercise, the weight, and reps × sets.",
        "For running or cardio: distance, time, and how it felt.",
        "A one-word note on energy or soreness — patterns show up fast.",
      ] },
      { p: "That's it. The goal is a record you'll actually keep, not a spreadsheet you'll abandon in a week." },
      { h: "Remove the friction" },
      { p: "The best tracking method is the one you'll stick with. If logging takes too long, you'll stop. Felcin makes it a few taps to log a workout or run, and it feeds straight into your streak and your profile — so the record keeps itself and you get the motivation of seeing it add up." },
      { h: "Review it, don't just record it" },
      { p: "Data is only useful if you look back at it. Once a week, glance at your log: Are the numbers trending up? Did a nagging ache show up on heavy days? Are you actually hitting your sessions, or does the calendar have holes? Five minutes of review each week is how you spot plateaus before they stall you." },
      { h: "Let it compound" },
      { p: "A single logged workout is nice. A year of them is a story — and an unbreakable case that you're better than you were. That long record is the real payoff of tracking: proof that the work is working." },
    ],
    cta: { label: "Log your workouts on Felcin", href: "/login" },
  },
  {
    slug: "beginner-workout-split",
    title: "The Best Beginner Workout Split: A Simple Weekly Plan",
    description:
      "A straightforward beginner workout split you can start this week — how many days, what to train, and how to progress. No overthinking, just a plan that works.",
    keywords: ["beginner workout split", "workout split for beginners", "weekly workout plan", "full body workout routine", "gym routine for beginners"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "How many days, what to train each day, and how to progress — without overthinking it.",
    readTime: "5 min read",
    body: [
      { p: "Beginners spend weeks agonizing over the \"perfect\" split when almost any sensible plan works if you show up and add weight over time. Here's a simple, proven starting point you can begin this week." },
      { h: "Start with full-body, 3 days a week" },
      { p: "For your first few months, a full-body workout three times a week beats fancier splits. You hit every muscle group often, you get frequent practice on the main movements, and you have built-in rest days. A classic week looks like:" },
      { list: [
        "Monday: full body (squat, push, pull, core).",
        "Wednesday: full body (hinge, push, pull, core).",
        "Friday: full body (squat or lunge, push, pull, core).",
      ] },
      { p: "Each session, pick one movement from each category and do 3 sets of 8–12 reps." },
      { h: "The movement categories" },
      { list: [
        "Squat: goblet squat, bodyweight squat, leg press.",
        "Hinge: Romanian deadlift, hip thrust, kettlebell swing.",
        "Push: push-up, dumbbell bench press, overhead press.",
        "Pull: row, lat pulldown, assisted pull-up.",
        "Core: plank, dead bug, hanging knee raise.",
      ] },
      { h: "When to switch to an upper/lower split" },
      { p: "Once full-body sessions start taking too long or you want to train 4 days a week, move to an upper/lower split: two upper-body days and two lower-body days. This lets you add volume per muscle group without marathon workouts. Most people don't need this for the first 3–6 months." },
      { h: "Progress the right way" },
      { p: "The split matters far less than progression. Each week, try to do a little more than last — one more rep, a little more weight, better form. That's only possible if you're tracking your sessions, so you know what \"last time\" actually was." },
      { h: "Stay consistent" },
      { p: "The best split is the one you repeat. Three solid full-body days a week, done for months, will out-build any elaborate program you quit after two weeks. Keep a streak going, log every session, and let the plan do its job." },
    ],
    cta: { label: "Plan and track your split on Felcin", href: "/login" },
  },
  {
    slug: "how-to-stay-motivated-to-work-out",
    title: "How to Stay Motivated to Work Out When You Don't Feel Like It",
    description:
      "Motivation fades — systems don't. Learn how to stay motivated to work out using accountability, streaks, and community so you train even on the hard days.",
    keywords: ["how to stay motivated to work out", "workout motivation", "fitness motivation", "accountability fitness", "stay consistent exercise"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "Motivation fades — systems don't. Build the accountability that trains for you.",
    readTime: "4 min read",
    body: [
      { p: "Everyone's motivated in January. The people who are still training in March aren't more disciplined — they've just built systems that work when motivation doesn't. Here's how to stop relying on how you feel." },
      { h: "Stop waiting to feel motivated" },
      { p: "Motivation is a feeling, and feelings are unreliable. If you only train when you feel like it, you'll train about a third of the time. The fix is to make the decision once — set your days and times — and then just follow the schedule, no daily negotiation required." },
      { h: "Use accountability" },
      { p: "The single biggest predictor of whether people stick with exercise is accountability: someone, or something, that notices when you show up and when you don't. Training on a platform where friends and people you follow can see your activity turns a private promise into a public one — and public promises get kept." },
      { h: "Let a streak carry you" },
      { p: "A visible streak does your motivation for you on the days you're running low. When you've trained 20 days in a row, you'll find a way to make it 21 — not because you feel like it, but because you don't want to lose the chain. Felcin tracks your streak automatically so the number is always there, pulling you forward." },
      { h: "Make it social" },
      { p: "Working out alone is hard to sustain. Following creators whose training you actually want to do, joining a challenge, and cheering other people on makes fitness something you look forward to instead of a chore. Competition and community are two of the oldest motivators there are — use them." },
      { list: [
        "Follow a few athletes who train the way you want to.",
        "Join a challenge when your own motivation dips.",
        "Share a workout so your people can root for you.",
      ] },
      { h: "Shrink the bad days" },
      { p: "On days you really can't face a full session, do the smallest possible version — 10 minutes, one exercise, a short walk. It keeps the habit alive, protects your streak, and more often than not, starting is the hardest part and you end up doing the whole thing anyway." },
    ],
    cta: { label: "Find your crew on Felcin", href: "/explore" },
  },
  {
    slug: "how-fitness-creators-make-money",
    title: "How Fitness Creators Make Money Online in 2026",
    description:
      "A clear breakdown of how fitness creators make money — tips, subscriptions, premium workouts, and creator funds — and how to start earning from your training audience.",
    keywords: ["how fitness creators make money", "fitness influencer income", "monetize fitness content", "earn as a fitness creator", "fitness creator platform"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "Tips, subscriptions, premium workouts, creator funds — how training an audience pays.",
    readTime: "5 min read",
    body: [
      { p: "Fitness is one of the most monetizable niches online because the audience is motivated to spend on results. If you train and people want to train like you, there are more ways than ever to earn from it. Here's how the money actually works." },
      { h: "Tips and direct support" },
      { p: "The simplest model: people who value your content can tip you directly. It costs nothing to set up, there's no paywall, and it rewards you for the free content that grows your audience in the first place." },
      { h: "Subscriptions" },
      { p: "Recurring revenue is the foundation of a sustainable creator business. A monthly subscription gives your most engaged followers premium access — exclusive workouts, programs, or community — and gives you predictable income instead of one-off spikes." },
      { h: "Premium and pay-per-view workouts" },
      { p: "Not everyone wants a subscription, but many will pay once for a specific program — a 6-week plan, a technique breakdown, a recorded session they can follow along with. Selling individual premium workouts lets you monetize without locking everything behind a membership." },
      { h: "Creator funds" },
      { p: "Some platforms pay creators directly out of a shared fund based on engagement, so you earn from the reach of your content even before you've built out paid products. It's a way to get paid while your audience is still growing." },
      { h: "How to start" },
      { p: "You don't need a huge following to begin — you need a platform that pays out cleanly and a reason for people to follow you. On Felcin, creators earn from tips, subscriptions, premium workouts and the creator fund, all paid out automatically. The playbook is straightforward:" },
      { list: [
        "Post training content consistently and build a following.",
        "Turn on monetization and set up subscriptions or premium workouts.",
        "Let Ghost Workouts turn your recorded sessions into something people pay to train alongside.",
      ] },
      { p: "The creators who earn the most aren't always the most elite athletes — they're the most consistent, and the most generous with free value. Show up, help people train, and the money follows." },
    ],
    cta: { label: "Start earning as a creator on Felcin", href: "/login" },
  },
  {
    slug: "how-many-days-a-week-should-you-work-out",
    title: "How Many Days a Week Should You Work Out?",
    description:
      "How many days a week should you work out? The honest answer for beginners, how to balance training and recovery, and why consistency beats frequency.",
    keywords: ["how many days a week should i work out", "how often to exercise", "workout frequency", "how many rest days", "training frequency beginner"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "The honest answer — and why the number you'll actually stick to matters more.",
    readTime: "4 min read",
    body: [
      { p: "\"How many days a week should I work out?\" is one of the most-searched fitness questions — and the answer is less about a magic number than about what you can repeat week after week. Here's how to think about it." },
      { h: "The short answer: 3 to 5 days" },
      { p: "For most people chasing general health, strength, or weight loss, three to five training days a week is the sweet spot. Three days is plenty to make real progress as a beginner. Five is about as much as most people can recover from without a structured program. More isn't automatically better — recovery is when your body actually adapts." },
      { h: "Match frequency to your goal" },
      { list: [
        "General health: 3 days of mixed strength and cardio.",
        "Build strength/muscle: 3–4 days of resistance training.",
        "Running or endurance: 3–4 runs, mixing easy and harder efforts.",
        "Weight loss: 4–5 active days, but diet does most of the work.",
      ] },
      { h: "Don't skip rest days" },
      { p: "Rest days aren't lost progress — they're when progress happens. Muscles rebuild, your nervous system recovers, and you come back stronger. At least one or two rest (or easy active-recovery) days a week keeps you healthy and prevents the burnout that ends most fitness streaks." },
      { h: "The number you'll keep beats the number on paper" },
      { p: "A realistic three-day plan you follow for a year will transform you. An ambitious six-day plan you abandon in three weeks won't. Pick a frequency you can protect even on busy weeks, lock it into your schedule, and let consistency compound." },
      { p: "Felcin makes that easy to hold yourself to: log each session, watch your streak build, and see your weekly pattern at a glance so you know whether you're actually hitting your target." },
    ],
    cta: { label: "Set your training schedule on Felcin", href: "/login" },
  },
  {
    slug: "how-to-build-muscle-beginner-guide",
    title: "How to Build Muscle: A Beginner's Guide to Getting Stronger",
    description:
      "How to build muscle as a beginner — the three things that actually matter (progressive overload, protein, recovery) and a simple plan to start putting on size.",
    keywords: ["how to build muscle", "build muscle for beginners", "muscle gain", "how to get stronger", "hypertrophy basics"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "The three things that actually build muscle — and the noise you can ignore.",
    readTime: "5 min read",
    body: [
      { p: "Building muscle isn't complicated, but the internet makes it feel that way. Strip away the supplements and gimmicks and it comes down to three things done consistently over months. Here's what actually matters." },
      { h: "1. Progressive overload" },
      { p: "Muscle grows in response to doing more than it's used to. That means gradually increasing the challenge — more weight, more reps, or more sets over time. If you lift the same weights for the same reps every week, your body has no reason to change. The practical rule: each week, try to beat last week by a little. You can only do that if you track your sessions." },
      { h: "2. Enough protein" },
      { p: "Muscle is built from protein, and most beginners don't eat enough. A common, evidence-based target is roughly 0.7–1 gram of protein per pound of bodyweight per day. Spread it across your meals, prioritize whole sources (meat, fish, eggs, dairy, legumes), and you've covered the single most important nutrition factor for growth." },
      { h: "3. Recovery" },
      { p: "You don't grow in the gym — you grow while you recover from it. That means sleep (7–9 hours), rest days between hard sessions for the same muscles, and not training through sharp pain. Chronic under-recovery stalls progress faster than any training mistake." },
      { h: "A simple starting plan" },
      { list: [
        "Train each muscle group about twice a week (a full-body or upper/lower split works great).",
        "Pick compound movements: squats, hinges, presses, rows, pull-ups.",
        "3–4 sets of 6–12 reps per exercise, stopping a rep or two short of failure.",
        "Add a little weight or a rep whenever you can.",
      ] },
      { h: "Be patient and track everything" },
      { p: "Real muscle is built in months and years, not weeks. The people who succeed are the ones who log their lifts, apply progressive overload, and keep showing up. Felcin's workout log makes that record effortless — so every session builds on the last." },
    ],
    cta: { label: "Track your lifts on Felcin", href: "/login" },
  },
  {
    slug: "what-to-eat-before-and-after-a-workout",
    title: "What to Eat Before and After a Workout",
    description:
      "What to eat before and after a workout to fuel performance and recovery — simple, practical food choices, timing, and why the basics matter more than supplements.",
    keywords: ["what to eat before a workout", "post workout meal", "pre workout food", "what to eat after workout", "workout nutrition"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "Simple pre- and post-workout fuel — no supplements required.",
    readTime: "4 min read",
    body: [
      { p: "You don't need expensive powders to eat well around training. A little real food at the right times covers most of what your body needs to perform and recover. Here's the practical version." },
      { h: "Before a workout" },
      { p: "The goal before training is easy energy without a heavy stomach. A small meal or snack with carbs and a bit of protein, eaten 1–3 hours before, works for most people:" },
      { list: [
        "A banana with a spoon of peanut butter.",
        "Oatmeal with fruit.",
        "Yogurt and berries.",
        "A slice of toast with eggs.",
      ] },
      { p: "If you train first thing in the morning and can't stomach food, a small piece of fruit or even just water is fine for a normal-length session." },
      { h: "After a workout" },
      { p: "After training, you want protein to repair muscle and carbs to refill energy. The old \"anabolic window\" panic is overblown — you don't need to eat within 30 minutes — but getting a solid meal in within a couple of hours is smart. Good options:" },
      { list: [
        "Chicken or fish with rice and vegetables.",
        "Eggs with toast and fruit.",
        "A protein shake with a banana if you're short on time.",
        "Greek yogurt with granola.",
      ] },
      { h: "The things that matter more" },
      { p: "Timing is the fine-tuning. The big levers are total daily protein, eating enough (or slightly less, if losing fat) overall, and staying hydrated. Nail those consistently and the pre/post details are just polish. Keep it simple, repeat it daily, and let your training do the rest." },
    ],
    cta: { label: "Log your training on Felcin", href: "/login" },
  },
  {
    slug: "why-rest-days-matter",
    title: "Rest Days: Why Recovery Makes You Stronger",
    description:
      "Rest days aren't lazy — they're when your body gets stronger. Learn how many rest days you need, signs you need one, and how active recovery keeps progress going.",
    keywords: ["rest days", "why rest days matter", "active recovery", "overtraining signs", "how many rest days per week"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "Growth happens between workouts, not during them. Here's how to recover right.",
    readTime: "4 min read",
    body: [
      { p: "If you think rest days are wasted days, you've got it backwards. Training is the stimulus; recovery is when your body actually responds to it by getting stronger. Skip recovery and you don't get more progress — you get less." },
      { h: "What happens on a rest day" },
      { p: "During hard training you create small amounts of muscle damage and fatigue. Rest is when your body repairs that tissue, refills energy stores, and lets your nervous system recover. Come back too soon, too often, and you train on a system that never fully rebuilt — so you plateau or go backwards." },
      { h: "How many rest days do you need?" },
      { p: "For most people, one to three rest or easy days a week is right, depending on how hard and how often you train. Beginners often need more recovery than they expect because every session is a big stimulus. Listen to your body more than a rigid rule." },
      { h: "Signs you need a rest day" },
      { list: [
        "Persistent soreness that doesn't ease up.",
        "Strength or performance going down, not up.",
        "Poor sleep, low mood, or constant fatigue.",
        "Nagging aches that are turning into pain.",
      ] },
      { h: "Active recovery beats total shutdown" },
      { p: "A rest day doesn't have to mean the couch. Light movement — a walk, an easy bike ride, mobility work, a gentle swim — boosts blood flow and can help you recover faster while keeping your streak alive. On Felcin you can log active-recovery days too, so taking care of yourself still counts toward your consistency." },
      { h: "Rest is part of the plan" },
      { p: "The strongest, most consistent people treat recovery as seriously as training. Build rest into your week on purpose, and you'll train harder on the days that count." },
    ],
    cta: { label: "Plan training and recovery on Felcin", href: "/login" },
  },
  {
    slug: "how-to-run-faster",
    title: "How to Run Faster: Train Your Pace the Smart Way",
    description:
      "How to run faster without getting hurt — the mix of easy miles, intervals, and tracking that actually improves your pace. A simple plan for runners of any level.",
    keywords: ["how to run faster", "improve running pace", "running intervals", "run faster training", "increase running speed"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "The counterintuitive truth: most of running faster is running slower.",
    readTime: "5 min read",
    body: [
      { p: "Everyone wants to run faster, and most people try to do it by running hard all the time — which is exactly why they stall or get injured. Real speed comes from a smarter mix of efforts. Here's how to actually improve your pace." },
      { h: "Run most of your miles easy" },
      { p: "This surprises people: the fastest runners do the majority of their running slowly. Easy, conversational-pace runs build the aerobic engine that lets you sustain speed later. If every run is a hard run, you're always a little too tired to go truly fast when it counts — and always a little closer to injury." },
      { h: "Add one interval session a week" },
      { p: "To get faster, you do need some fast running — but in controlled doses. One speed session a week is plenty for most people. A simple starting workout:" },
      { list: [
        "Warm up with 10 minutes of easy jogging.",
        "Run 1 minute hard, then jog 2 minutes easy. Repeat 6–8 times.",
        "Cool down with 5–10 minutes easy.",
      ] },
      { p: "As you adapt, lengthen the hard intervals or shorten the recovery." },
      { h: "Track your pace to see it working" },
      { p: "Speed gains are gradual, so you need data to see them. Tracking your runs with GPS lets you watch your average pace at the same effort drop over weeks — the clearest proof your training is working. Felcin's run tracker records pace, distance and route automatically so the trend is right there on your profile." },
      { h: "Don't forget strength and recovery" },
      { p: "Stronger legs and a solid core make you a more efficient, faster runner — a couple of short strength sessions a week pay off. And speed work is demanding, so respect your rest days. Easy miles, one hard session, strength, recovery, and consistent tracking: that's the whole recipe." },
    ],
    cta: { label: "Track your pace on Felcin", href: "/login" },
  },
  {
    slug: "how-to-stop-skipping-the-gym",
    title: "How to Stop Skipping the Gym for Good",
    description:
      "Why you keep skipping the gym and how to fix it — remove friction, schedule it, make it social, and use streaks and accountability so showing up becomes automatic.",
    keywords: ["how to stop skipping the gym", "why i skip workouts", "build gym habit", "stop skipping workouts", "gym consistency"],
    published: "2026-11-20",
    updated: "2026-11-20",
    excerpt: "Fix the reasons you bail — not your willpower. Make showing up the easy choice.",
    readTime: "4 min read",
    body: [
      { p: "If you keep skipping the gym, the problem usually isn't that you're lazy — it's that showing up has too much friction and too little accountability. Fix those two things and consistency gets dramatically easier." },
      { h: "Remove the friction" },
      { p: "Every obstacle between you and your workout is a chance to bail. Shrink them: pack your bag the night before, pick a gym that's on your route, lay your clothes out, and decide your exact session in advance so you're not standing around deciding. The goal is to make starting almost automatic." },
      { h: "Schedule it like an appointment" },
      { p: "\"I'll go when I have time\" means you won't. Put specific workout times in your calendar and treat them like meetings you can't move. Deciding once, in advance, beats re-deciding every single day when motivation is low." },
      { h: "Make it social and visible" },
      { p: "You're far less likely to skip when someone would notice. Training on a platform where friends and the people you follow can see your activity turns a private intention into a public commitment. A visible workout streak does the same thing — once you've got a chain going, you don't want to be the one who breaks it." },
      { list: [
        "Follow a few people who train consistently.",
        "Let your streak build so skipping has a visible cost.",
        "Join a challenge when you need extra pressure to show up.",
      ] },
      { h: "Shrink the session, don't skip it" },
      { p: "On days you really don't want to go, don't negotiate between \"full workout\" and \"nothing.\" Negotiate down to the smallest version — 15 minutes, a few key lifts, a short run. You keep the habit and the streak alive, and more often than not you end up doing more once you've started." },
      { h: "Let consistency snowball" },
      { p: "Every time you show up when you didn't feel like it, the habit gets stronger. Felcin is built to make that loop visible — log the session, keep the streak, and let the momentum carry you to the next one." },
    ],
    cta: { label: "Build the habit on Felcin", href: "/login" },
  },
];

export function getGuide(slug: string): Guide | undefined {
  return GUIDES.find((g) => g.slug === slug);
}
