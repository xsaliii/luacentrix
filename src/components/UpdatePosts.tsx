import { useEffect, useState } from 'react'
import { IconArrowsMaximize } from '@tabler/icons-react'
import { useStore, type UpdatePost } from '../lib/store'
import { api, isApiConfigured } from '../lib/api'
import { IconButton, Modal } from './ui'

const KIND_LABELS: Record<string, string> = { '+': 'Added', '-': 'Removed', '/': 'Improved' }

function parseLine(line: string): { kind: string; text: string } {
  const match = /^\s*\[([+\-/])\]\s*(.*)$/.exec(line)
  if (match) return { kind: match[1]!, text: match[2]! }
  return { kind: '', text: line }
}

export function UpdatePostCard({ post, onExpand }: { post: UpdatePost; onExpand?: () => void }) {
  const lines = post.body.split('\n').map(item => item.trim()).filter(Boolean).map(parseLine)
  return <article className="update-post-card">
    {post.image && <img className="update-post-image" src={post.image} alt="" loading="lazy" />}
    <div className="update-post-head">
      <div className="update-post-head-text">
        <h3>{post.title}</h3>
        <span className="update-post-meta">{post.authorName} · <time dateTime={new Date(post.createdAt).toISOString()}>{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(post.createdAt)}</time></span>
      </div>
      {onExpand && <IconButton label="View all update logs" onClick={onExpand} className="update-post-expand"><IconArrowsMaximize size={17} aria-hidden="true" /></IconButton>}
    </div>
    <ul className="update-post-lines">
      {lines.map((line, index) => <li key={index} className={line.kind ? `update-line update-line-${line.kind === '+' ? 'added' : line.kind === '-' ? 'removed' : 'improved'}` : 'update-line'}>
        {line.kind && <span className="update-kind" aria-label={KIND_LABELS[line.kind]}>[{line.kind}]</span>}
        <span>{line.text}</span>
      </li>)}
    </ul>
  </article>
}

export function AllUpdatesModal({ posts, onClose }: { posts: UpdatePost[]; onClose: () => void }) {
  return <Modal title="All update logs" description={posts.length === 1 ? '1 update post, newest first.' : `${posts.length} update posts, newest first.`} onClose={onClose} wide>
    <div className="update-modal-list">
      {posts.map(post => <UpdatePostCard key={post.id} post={post} />)}
    </div>
  </Modal>
}

export function useUpdatePosts(): UpdatePost[] {
  const localPosts = useStore(state => state.updates)
  const [remotePosts, setRemotePosts] = useState<UpdatePost[]>([])
  useEffect(() => {
    if (!isApiConfigured()) return
    let cancelled = false
    api.fetchUpdates().then(posts => { if (!cancelled) setRemotePosts(posts) }).catch(() => {})
    return () => { cancelled = true }
  }, [])
  const seen = new Set<string>()
  const merged: UpdatePost[] = []
  for (const post of [...localPosts, ...remotePosts]) {
    if (seen.has(post.id)) continue
    seen.add(post.id)
    merged.push(post)
  }
  return merged.sort((a, b) => b.createdAt - a.createdAt)
}
