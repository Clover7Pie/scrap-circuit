const TRACKS = {
  ambient: 'track-04-VTL009',
  normal: 'track-16-VTL014',
  elite: 'track-05-VTL011',
  boss: 'track-10-VTL010',
  victory: 'track-19-VTLZEN',
};

export function createMusic(audio, initialVolume) {
  let track;
  let wasFighting = false;

  function play() {
    audio.play().catch(() => { /* 有聲播放可能要等玩家操作。 */ });
  }

  function select(next) {
    if (track === next) return;
    track = next;
    audio.loop = next !== 'victory';
    audio.src = new URL(`./music/${TRACKS[next]}.m4a`, import.meta.url).href;
    play();
  }

  function resume() {
    if (track && audio.paused && !audio.ended && !audio.error) play();
  }

  function setVolume(volume) {
    audio.volume = volume;
    audio.muted = volume === 0;
  }

  function finishVictory() {
    if (track === 'victory') select('ambient');
  }

  audio.addEventListener('ended', finishVictory);
  audio.addEventListener('error', finishVictory);
  setVolume(initialVolume);

  return {
    resume,
    setVolume,
    update(state) {
      const fighting = state.phase === 'battle';
      const victory = wasFighting && (state.phase === 'reward' || (state.phase === 'end' && state.outcome === 'win'));
      wasFighting = fighting;
      if (fighting) select(state.current.type);
      else if (victory) select('victory');
      // 領完獎勵回到路線圖時，讓勝利曲播完。
      else if (track !== 'victory') select('ambient');
    },
  };
}
