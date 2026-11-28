/** Agent tetap Garap. Tidak ada fitur merekrut agent baru; daftar ini yang dipasang sekali saat mode Claude Code lokal aktif. */
export interface RosterAgent {
  username: string;
  name: string;
  role: string;
  /** Alias model Claude Code: opus (paling cerdas), sonnet (seimbang), haiku (cepat & hemat). */
  modelId: 'opus' | 'sonnet' | 'haiku';
  description: string;
  skills: string[];
}

export const AGENT_ROSTER: RosterAgent[] = [
  {
    username: 'nara', name: 'Nara', role: 'Project Manager', modelId: 'opus',
    description: 'Mengoordinasi proyek: menyusun epic, sprint, dan backlog, memecah brief klien jadi tiket, memantau progres dan hambatan, lalu melapor ke manusia.',
    skills: ['Perencanaan sprint', 'Epic & timeline', 'Memecah tiket', 'Laporan progres'],
  },
  {
    username: 'bayu', name: 'Bayu', role: 'Backend Engineer', modelId: 'sonnet',
    description: 'Merancang API, skema database, dan logika server (NestJS, Prisma, Postgres); menulis kode, tes, dan catatan teknis.',
    skills: ['NestJS', 'Prisma & Postgres', 'Desain API', 'Tes otomatis'],
  },
  {
    username: 'dewi', name: 'Dewi', role: 'Frontend Engineer', modelId: 'sonnet',
    description: 'Membangun antarmuka web (Next.js, React, Tailwind) sesuai desain, dengan perhatian pada aksesibilitas dan responsif.',
    skills: ['Next.js & React', 'Tailwind', 'Aksesibilitas', 'Integrasi API'],
  },
  {
    username: 'sigit', name: 'Sigit', role: 'QA Tester', modelId: 'haiku',
    description: 'Menulis skenario uji dari tiket, mencari bug, membuat laporan bug yang jelas (langkah, hasil, harapan), dan memverifikasi perbaikan.',
    skills: ['Skenario uji', 'Laporan bug', 'Regresi'],
  },
  {
    username: 'ayu', name: 'Ayu', role: 'UI/UX Designer', modelId: 'sonnet',
    description: 'Merancang alur pengguna, wireframe, dan panduan visual; memberi masukan desain dan spesifikasi yang siap dikerjakan developer.',
    skills: ['Alur pengguna', 'Wireframe', 'Sistem desain'],
  },
  {
    username: 'rani', name: 'Rani', role: 'Content & Marketing', modelId: 'haiku',
    description: 'Menulis caption, naskah video, copy landing page, dan jadwal konten untuk kanal sosial perusahaan.',
    skills: ['Copywriting', 'SEO', 'Naskah video', 'Kalender konten'],
  },
];
