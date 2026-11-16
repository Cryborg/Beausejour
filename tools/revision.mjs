// Révisions git du dépôt, pour les outils qui comparent la copie de travail à une révision
// (comparer-rendu.mjs, comparer-son.mjs).
import { spawn, spawnSync } from 'node:child_process';
import { ROOT } from './chrome.mjs';

/** Identifiant du commit que désigne `ref` (branche, étiquette, `HEAD~2`…) ; échoue s'il n'existe pas. */
export function resolveCommit(ref) {
  const revision = spawnSync('git', ['-C', ROOT, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { encoding: 'utf8' });
  if (revision.status !== 0) throw new Error(`révision git inconnue : ${ref}`);
  return revision.stdout.trim();
}

/**
 * Exporte le commit dans `dir`, en entier, ou ses seuls `paths` s'il y en a :
 * `git archive <commit> [chemins] | tar -x`.
 */
export async function exportCommit(commit, dir, paths = []) {
  const archive = spawn('git', ['-C', ROOT, 'archive', commit, ...paths], { stdio: ['ignore', 'pipe', 'inherit'] });
  const tar = spawn('tar', ['-x', '-C', dir], { stdio: ['pipe', 'inherit', 'inherit'] });
  archive.stdout.pipe(tar.stdin);
  const codes = await Promise.all([archive, tar].map((child) => new Promise((done) => child.on('close', done))));
  if (codes.some((code) => code !== 0)) throw new Error(`export de ${commit.slice(0, 7)} impossible (git archive | tar)`);
}
