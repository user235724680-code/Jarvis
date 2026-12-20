import type { TvScene } from "../types";

export const TV_SCENES: TvScene[] = [
  {
    id: "documentary",
    title: "High Peaks",
    subtitle: "Himalayan Ridge · 4K HDR",
    category: "Nature",
    imageUrl: "/src/assets/images/tv_scene_documentary_1797780991383.jpg",
    ambientGlow: "rgba(96, 165, 250, 0.24)",
    samplePrompts: [
      "What animal is on the screen right now?",
      "How does it survive in this cold climate?",
      "Where in the world would this be filmed?",
    ],
  },
  {
    id: "cooking",
    title: "Table in Siena",
    subtitle: "Truffle Tagliatelle · Live Kitchen",
    category: "Cooking",
    imageUrl: "/src/assets/images/tv_scene_cooking_1797780991040.jpg",
    ambientGlow: "rgba(251, 191, 36, 0.22)",
    samplePrompts: [
      "What dish is the chef preparing?",
      "What ingredients can you spot in the pan?",
      "Give me a quick tip for finishing fresh pasta.",
    ],
  },
  {
    id: "basketball",
    title: "Courtside Tonight",
    subtitle: "Regular Season · Live Broadcast",
    category: "Sports",
    imageUrl: "/src/assets/images/tv_scene_basketball_1797780991603.jpg",
    ambientGlow: "rgba(129, 140, 248, 0.22)",
    samplePrompts: [
      "Describe what is happening on the court.",
      "What jersey numbers are driving the ball?",
      "How are the defenders positioned right now?",
    ],
  },
  {
    id: "scifi",
    title: "Outer Horizon",
    subtitle: "Feature Film · Atmos Cinema",
    category: "Cinema",
    imageUrl: "/src/assets/images/tv_scene_scifi_1797780993201.jpg",
    ambientGlow: "rgba(56, 189, 248, 0.24)",
    samplePrompts: [
      "Describe the planet visible outside the window.",
      "What mood does the lighting create here?",
      "What movies look similar to this shot?",
    ],
  },
  {
    id: "protected",
    title: "Protected Stream",
    subtitle: "Encrypted DRM Output · Black Frame Test",
    category: "DRM Test",
    isDrmProtected: true,
    ambientGlow: "rgba(148, 163, 184, 0.14)",
    samplePrompts: [
      "Recommend a quiet sci-fi movie for tonight.",
      "Explain why HDR looks better in a dark room.",
      "What's the difference between Dolby Atmos and stereo?",
    ],
  },
];
