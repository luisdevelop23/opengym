import { describe, it, expect, afterEach } from 'vitest'
import { EXDB, EXIDX } from './exercises.js'
import esNames from '../names/es.js'
import { setLang, nameFor, fold, matchesName } from './i18n.js'
import { bandView } from './band.js'

describe('Spanish exercise names pack', () => {
  afterEach(async () => {
    await setLang('en')
  })

  it('covers every exercise id in EXDB with a non-empty Spanish name and no extra keys', () => {
    const dbIds = new Set(EXDB.map(e => e.id))
    const packIds = Object.keys(esNames)
    expect(packIds.length).toBe(EXDB.length)
    for (const id of dbIds) {
      expect(typeof esNames[id]).toBe('string')
      expect(esNames[id].trim().length).toBeGreaterThan(0)
    }
    for (const id of packIds) {
      expect(dbIds.has(id)).toBe(true)
    }
  })

  it('resolves built-in names by id in Spanish and keeps custom exercise names untouched', async () => {
    const bench = EXIDX['0025']
    const custom = { id: 'c_custom1', n: 'My press', bp: 'chest', custom: true }

    await setLang('en')
    expect(nameFor(bench)).toBe('barbell bench press')
    expect(nameFor(custom)).toBe('My press')

    await setLang('es')
    expect(nameFor(bench)).toBe(esNames['0025'])
    expect(nameFor(bench)).toContain('press de banca')
    expect(nameFor(custom)).toBe('My press')
  })

  it('matches searches accent-insensitively in both Spanish and English', async () => {
    await setLang('es')
    const bench = EXIDX['0025']
    const tri = EXIDX['0241']

    expect(matchesName(bench, fold('press de banca'))).toBe(true)
    expect(matchesName(bench, fold('bench press'))).toBe(true)
    expect(matchesName(tri, fold('triceps'))).toBe(true)
    expect(matchesName(tri, fold('tríceps'))).toBe(true)
    expect(matchesName(bench, fold('sentadilla'))).toBe(false)
  })

  it('sends translated Spanish names to the Mi Band snapshot when Spanish is active', async () => {
    await setLang('es')
    const S = {
      unit: 'kg', restSec: 90, lang: 'es',
      active: {
        id: 'w1', name: 'Pecho', start: 1000, cur: 0,
        entries: [{ k: 'e1', id: '0025', target: { sets: 3, reps: 8, weight: 60 }, sets: [{ k: 's1', w: 60, r: 8, done: false }] }]
      },
      workouts: []
    }
    const { s } = bandView(S, 2000)
    expect(s.ents[0].n).toBe(esNames['0025'].slice(0, 40))
  })
})
