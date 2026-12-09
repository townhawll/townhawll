type IntakeTitle = {
  type: "GAME" | "MOVIE" | "SERIES";
  title: string;
  year: number;
  providerId?: string;
};

// Lookup inputs only. The provider candidate owns every catalogue value.
export const catalogueRoster: readonly IntakeTitle[] = [
  { type: "GAME", title: "Elden Ring", year: 2022, providerId: "119133" },
  { type: "MOVIE", title: "Dune: Part Two", year: 2024, providerId: "693134" },
  { type: "SERIES", title: "Attack on Titan", year: 2013, providerId: "1429" },
  {
    type: "MOVIE",
    title: "Avengers: Infinity War",
    year: 2018,
    providerId: "299536",
  },
  { type: "GAME", title: "Sekiro: Shadows Die Twice", year: 2019 },
  {
    type: "GAME",
    title: "Baldur's Gate III",
    year: 2023,
    providerId: "119171",
  },
  { type: "GAME", title: "Divinity: Original Sin II", year: 2017 },
  { type: "GAME", title: "Cyberpunk 2077", year: 2020 },
  { type: "GAME", title: "The Witcher 3: Wild Hunt", year: 2015 },
  { type: "GAME", title: "Hades", year: 2020 },
  { type: "GAME", title: "Stardew Valley", year: 2016 },
  { type: "GAME", title: "Hollow Knight", year: 2017 },
  { type: "GAME", title: "Portal 2", year: 2011 },
  { type: "GAME", title: "Red Dead Redemption 2", year: 2018 },
  { type: "GAME", title: "It Takes Two", year: 2021 },
  {
    type: "GAME",
    title: "The Legend of Zelda: Breath of the Wild",
    year: 2017,
  },
  { type: "GAME", title: "Call of Duty: Modern Warfare 4", year: 2026 },
  { type: "GAME", title: "Fable", year: 2027 },
  { type: "MOVIE", title: "Dune", year: 2021 },
  { type: "MOVIE", title: "Dune: Part Three", year: 2026 },
  { type: "MOVIE", title: "Avengers: Endgame", year: 2019 },
  { type: "MOVIE", title: "Spider-Man: Into the Spider-Verse", year: 2018 },
  { type: "MOVIE", title: "Spider-Man: Across the Spider-Verse", year: 2023 },
  { type: "MOVIE", title: "Parasite", year: 2019 },
  { type: "MOVIE", title: "RRR", year: 2022 },
  { type: "MOVIE", title: "3 Idiots", year: 2009 },
  { type: "MOVIE", title: "Spirited Away", year: 2001 },
  { type: "MOVIE", title: "Your Name.", year: 2016 },
  { type: "MOVIE", title: "Interstellar", year: 2014 },
  { type: "MOVIE", title: "Everything Everywhere All at Once", year: 2022 },
  { type: "MOVIE", title: "Mad Max: Fury Road", year: 2015 },
  { type: "SERIES", title: "Breaking Bad", year: 2008 },
  { type: "SERIES", title: "Better Call Saul", year: 2015 },
  { type: "SERIES", title: "The Last of Us", year: 2023 },
  { type: "SERIES", title: "Fallout", year: 2024 },
  { type: "SERIES", title: "Arcane", year: 2021 },
  { type: "SERIES", title: "Cyberpunk: Edgerunners", year: 2022 },
  { type: "SERIES", title: "Severance", year: 2022 },
  { type: "SERIES", title: "Dark", year: 2017 },
  { type: "SERIES", title: "Squid Game", year: 2021 },
  { type: "SERIES", title: "Panchayat", year: 2020 },
  { type: "SERIES", title: "The Family Man", year: 2019 },
  { type: "SERIES", title: "Fullmetal Alchemist: Brotherhood", year: 2009 },
  { type: "SERIES", title: "Demon Slayer: Kimetsu no Yaiba", year: 2019 },
  { type: "SERIES", title: "Harry Potter", year: 2026 },
];
