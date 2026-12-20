// Camada antiga de provedores removida. Este arquivo mantém apenas os nomes
// usados pelo app e delega tudo à infraestrutura compartilhada (lib/intelligence.ts + src/).

export {
  PROVIDER_LABELS,
  allFreeModels,
  engineLabelFor,
  freeModelsFor,
  getOrchestrator,
  getPanelView,
  isModelFree,
  isValidProviderId,
  modeToProfileId,
  normalizeProfile,
  profileDisplayName,
  profileToMode,
  providerErrorSummary,
  resolveSelection,
  runProviderTest,
  toCoreModule,
  toOriginalModule,
  validModelFor,
} from './intelligence';
export type { Selection } from './intelligence';
