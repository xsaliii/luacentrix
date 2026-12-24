import { getApiBase } from './api'
import type { Project } from './store'

export function projectLogoUrl(project: Pick<Project, 'id' | 'hasKeyUiIcon' | 'keyUiIconUpdatedAt' | 'keyUiIconLocal'>): string {
  if (project.keyUiIconLocal) return project.keyUiIconLocal
  if (!project.hasKeyUiIcon) return ''
  const base = getApiBase() || (typeof window !== 'undefined' ? window.location.origin : '')
  return `${base}/keyui-icon/${project.id}${project.keyUiIconUpdatedAt ? `?v=${project.keyUiIconUpdatedAt}` : ''}`
}
