const SOURCES: Record<string, string> = {
  Linkvertise: '/providers/linkvertise.svg',
  LootLabs: '/providers/lootlabs.svg',
}

export function ProviderIcon({ provider, size = 16 }: { provider: string; size?: number }) {
  const src = SOURCES[provider]
  if (!src) return null
  return <img className="provider-icon" src={src} alt="" width={size} height={size} aria-hidden="true" />
}
