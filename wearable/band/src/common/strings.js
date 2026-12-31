// The band speaks the language openGym is set to. English where a language is not here yet.
const EN = {
  wait: 'Ready to train', waitHow: 'Start your workout in openGym on your phone.',
  routine: 'Routine', workout: 'Workout', rest: 'Rest', edit: 'Edit set', options: 'Options', finish: 'Finish', summary: 'Summary',
  exOf: 'Exercise {0} of {1}', setOf: 'Set {0} of {1}', sets: '{0}/{1} sets', reps: 'reps', done: 'Done', now: 'Now', later: 'For later',
  complete: 'Complete set', defer: 'Equipment busy', see: 'See routine', back: 'Back', restFor: 'Rest: {0}',
  held: 'Paused', pause: 'Pause', resume: 'Resume', more: '+15 s', skip: 'Skip rest', next: 'Next set',
  repsL: 'Reps', weight: 'Weight', save: 'Save', cancel: 'Cancel',
  paused: 'Workout paused', pauseAll: 'Pause workout', goOn: 'Resume workout', undo: 'Undo last set', vibOn: 'Vibration: on', vibOff: 'Vibration: off', end: 'Finish workout',
  sure: 'Finish now?', sureSub: '{0} of {1} sets logged. The rest stays undone.', sureAll: 'All {0} sets are logged.', keep: 'Keep training', endSave: 'Finish and save',
  ready: 'All done!', saved: 'Saved in openGym', waiting: 'Waiting for the phone', well: 'Completed!', ended: 'Workout saved', time: 'time', setsL: 'sets', volume: 'Total volume', ok: 'Done', leave: 'Exit the app',
  unsent: '{0} to send', only: 'It is the only one left'
}
const ES = {
  wait: 'Lista para entrenar', waitHow: 'Inicia tu entrenamiento en openGym desde el teléfono.',
  routine: 'Rutina', workout: 'Entreno', rest: 'Descanso', edit: 'Editar', options: 'Opciones', finish: 'Finalizar', summary: 'Resumen',
  exOf: 'Ejercicio {0} de {1}', setOf: 'Serie {0} de {1}', sets: '{0}/{1} series', reps: 'reps', done: 'Listo', now: 'Actual', later: 'Para después',
  complete: 'Completar serie', defer: 'Equipo ocupado', see: 'Ver rutina', back: 'Volver', restFor: 'Descanso: {0}',
  held: 'En pausa', pause: 'Pausar', resume: 'Reanudar', more: '+15 s', skip: 'Saltar descanso', next: 'Siguiente serie',
  repsL: 'Repeticiones', weight: 'Peso', save: 'Guardar', cancel: 'Cancelar',
  paused: 'Entreno en pausa', pauseAll: 'Pausar entreno', goOn: 'Reanudar entreno', undo: 'Deshacer serie', vibOn: 'Vibración: sí', vibOff: 'Vibración: no', end: 'Finalizar entreno',
  sure: '¿Terminar ya?', sureSub: '{0} de {1} series registradas. El resto queda sin hacer.', sureAll: 'Las {0} series están registradas.', keep: 'Seguir entrenando', endSave: 'Finalizar y guardar',
  ready: '¡Todo hecho!', saved: 'Guardado en openGym', waiting: 'Esperando al teléfono', well: '¡Completado!', ended: 'Entreno guardado', time: 'tiempo', setsL: 'series', volume: 'Volumen total', ok: 'Listo', leave: 'Salir de la app',
  unsent: '{0} por enviar', only: 'Es el único que queda'
}
export const LANGS = { en: EN, es: ES }
export function tr(lang, key, a, b) {
  const s = (LANGS[lang] || EN)[key] || EN[key] || key
  return s.replace('{0}', a).replace('{1}', b)
}
