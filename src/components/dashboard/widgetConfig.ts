export type DashboardWidgetId =
  | 'weekly-summary'
  | 'monthly-calendar'
  | 'muscle-radar'
  | 'personal-records'
  | 'kpi-strip'
  | 'weight-trend'
  | 'recent-activity'
  | 'glucose-trend'
  | 'pedometer-7d'
  | 'workout-lists';

export type WidgetSize = 'half' | 'full';

export interface DashboardWidgetMeta {
  id: DashboardWidgetId;
  title: string;
  description: string;
  defaultSize: WidgetSize;
  allowResize: boolean;
}

export interface DashboardLayoutState {
  visibleIds: DashboardWidgetId[];
  removedIds: DashboardWidgetId[];
  sizes: Partial<Record<DashboardWidgetId, WidgetSize>>;
}

export const DASHBOARD_WIDGETS: DashboardWidgetMeta[] = [
  {
    id: 'weekly-summary',
    title: 'Résumé de la semaine',
    description: 'Série active, volume total et évolution hebdomadaire.',
    defaultSize: 'full',
    allowResize: false,
  },
  {
    id: 'monthly-calendar',
    title: 'Calendrier mensuel',
    description: 'Vue des séances, cardio, pas et pesées du mois.',
    defaultSize: 'half',
    allowResize: true,
  },
  {
    id: 'muscle-radar',
    title: 'Radar musculaire',
    description: 'Répartition du travail par groupe musculaire.',
    defaultSize: 'half',
    allowResize: true,
  },
  {
    id: 'personal-records',
    title: 'Records personnels',
    description: 'Vos meilleures performances par exercice.',
    defaultSize: 'full',
    allowResize: false,
  },
  {
    id: 'kpi-strip',
    title: 'Indicateurs clés',
    description: 'Poids actuel, séances (7j), cardio (7j) et photos.',
    defaultSize: 'full',
    allowResize: false,
  },
  {
    id: 'weight-trend',
    title: 'Courbe de poids récente',
    description: 'Évolution de vos 14 dernières pesées.',
    defaultSize: 'half',
    allowResize: true,
  },
  {
    id: 'recent-activity',
    title: 'Activité récente',
    description: 'Dernières séances de musculation et de cardio.',
    defaultSize: 'half',
    allowResize: true,
  },
  {
    id: 'glucose-trend',
    title: 'Courbe de glycémie récente',
    description: 'Dernières lectures sanguines (date, heure et cible).',
    defaultSize: 'half',
    allowResize: true,
  },
  {
    id: 'pedometer-7d',
    title: 'Podomètre (7 derniers jours)',
    description: 'Pas effectués, calories brûlées et jour de la semaine.',
    defaultSize: 'half',
    allowResize: true,
  },
  {
    id: 'workout-lists',
    title: 'Listes d’entraînements',
    description: 'Accès rapide et démarrage en un clic de vos programmes.',
    defaultSize: 'half',
    allowResize: true,
  },
];

export const WIDGET_MAP: Record<DashboardWidgetId, DashboardWidgetMeta> =
  DASHBOARD_WIDGETS.reduce((acc, w) => {
    acc[w.id] = w;
    return acc;
  }, {} as Record<DashboardWidgetId, DashboardWidgetMeta>);

export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayoutState = {
  visibleIds: [
    'weekly-summary',
    'monthly-calendar',
    'muscle-radar',
    'personal-records',
    'kpi-strip',
    'weight-trend',
    'recent-activity',
    'pedometer-7d',
    'workout-lists',
  ],
  removedIds: ['glucose-trend'],
  sizes: {
    'weekly-summary': 'full',
    'monthly-calendar': 'half',
    'muscle-radar': 'half',
    'personal-records': 'full',
    'kpi-strip': 'full',
    'weight-trend': 'half',
    'recent-activity': 'half',
    'glucose-trend': 'half',
    'pedometer-7d': 'half',
    'workout-lists': 'half',
  },
};

const STORAGE_KEY = 'kinetik_dashboard_layout_v1';
const VALID_IDS = new Set<string>(DASHBOARD_WIDGETS.map((w) => w.id));

// Widgets added after the initial layout release that should appear once automatically
const AUTO_ADDED_WIDGETS: DashboardWidgetId[] = ['pedometer-7d', 'workout-lists'];

export function hasSavedDashboardLayout(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function normalizeDashboardLayout(raw: unknown): DashboardLayoutState | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Partial<DashboardLayoutState>;
  if (!Array.isArray(parsed.visibleIds) && !Array.isArray(parsed.removedIds) && !parsed.sizes) {
    return null;
  }

  const visibleIds = Array.isArray(parsed.visibleIds)
    ? Array.from(
        new Set(
          parsed.visibleIds.filter((id): id is DashboardWidgetId => VALID_IDS.has(id))
        )
      )
    : [...DEFAULT_DASHBOARD_LAYOUT.visibleIds];

  const removedIds = Array.isArray(parsed.removedIds)
    ? Array.from(
        new Set(
          parsed.removedIds.filter((id): id is DashboardWidgetId => VALID_IDS.has(id))
        )
      )
    : [];

  // Automatically surface newly introduced widgets only if user hasn't explicitly removed them
  for (const wid of AUTO_ADDED_WIDGETS) {
    if (!visibleIds.includes(wid) && !removedIds.includes(wid)) {
      visibleIds.push(wid);
    }
  }

  const sizes: Partial<Record<DashboardWidgetId, WidgetSize>> = {
    ...DEFAULT_DASHBOARD_LAYOUT.sizes,
  };
  if (parsed.sizes && typeof parsed.sizes === 'object') {
    for (const [k, v] of Object.entries(parsed.sizes)) {
      if (VALID_IDS.has(k) && (v === 'half' || v === 'full')) {
        sizes[k as DashboardWidgetId] = v;
      }
    }
  }

  return { visibleIds, removedIds, sizes };
}

export function loadDashboardLayout(): DashboardLayoutState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_DASHBOARD_LAYOUT;
    return normalizeDashboardLayout(JSON.parse(raw)) ?? DEFAULT_DASHBOARD_LAYOUT;
  } catch {
    return DEFAULT_DASHBOARD_LAYOUT;
  }
}

export function saveDashboardLayout(layout: DashboardLayoutState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // ignore quota/private mode
  }
}
