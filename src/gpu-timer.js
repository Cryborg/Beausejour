// Temps que la carte graphique passe sur une image, quand le navigateur sait le mesurer
// (extension WebGL 2 EXT_disjoint_timer_query_webgl2). Le temps du fil principal n'en dit
// rien : la carte travaille après lui, et c'est elle qui limite la cadence sur une puce
// modeste. Le régulateur de résolution s'en sert pour ne remonter que si elle a de la marge.

/**
 * Mesure, image par image, ce qui se passe entre `begin()` et `end()`. Les résultats arrivent
 * une à trois images plus tard : les requêtes attendent dans une file, lues par `read()`. Sans
 * l'extension, tout reste à null.
 */
export class GpuTimer {
  constructor(gl) {
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    /** Requêtes terminées dont le résultat n'est pas encore lu, de la plus ancienne à la plus récente. */
    this.pending = [];
    /** Requête en cours entre `begin` et `end`, ou null. */
    this.active = null;
    /** Dernier temps mesuré (s), ou null : pour les outils de mesure. */
    this.last = null;
  }

  /**
   * Commence la mesure de l'image. Une seule requête de ce type peut être active à la fois :
   * si une autre l'est déjà (un outil de mesure), cette image n'est pas mesurée.
   */
  begin() {
    const { gl, ext } = this;
    if (!ext || gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) !== null) return;
    this.active = gl.createQuery();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, this.active);
  }

  end() {
    if (!this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  /**
   * Le temps (s) de l'image la plus récente dont le résultat vient d'arriver, ou null s'il n'en
   * est arrivé aucun depuis la lecture précédente. Après une mesure disjointe (la carte a
   * changé de fréquence, ou a servi ailleurs), aucune requête en attente n'est fiable : toutes
   * sont jetées.
   */
  read() {
    const { gl, ext, pending } = this;
    if (pending.length === 0) return null;
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      for (const query of pending) gl.deleteQuery(query);
      pending.length = 0;
      return null;
    }
    let seconds = null;
    while (pending.length > 0 && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = pending.shift();
      seconds = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e9;
      gl.deleteQuery(query);
    }
    if (seconds !== null) this.last = seconds;
    return seconds;
  }
}
