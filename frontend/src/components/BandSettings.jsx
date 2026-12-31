import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { useBand, connectBand, installBand, forgetBand, setBandOn, bandProblem } from '../lib/band-link.js'
import { confirmSheet } from '../sheets.jsx'
import { Section, Row, Switch } from './ui.jsx'

export default function BandSettings() {
  const band = useStore(s => s.S.band)
  const { here, bundled, key, job, percent, ok, code } = useBand()
  if (!here) return null
  const connect = () => (key ? connectBand() : confirmSheet({
    title: t('Connect your Mi Band'),
    message: t('The band only accepts apps from whoever has its key, and Mi Fitness keeps that key in its log. In Mi Fitness open Profile → About and tap the logo until it exports the log. Then choose that file here: openGym takes only the key, encrypted, and it never leaves this phone.'),
    confirmText: t('Choose the log'),
    onConfirm: connectBand
  }))
  const working = job === 'install' ? t('Installing on the band… {0}%', percent) : job ? t('One moment…') : null
  return (
    <Section title="Mi Band" footer={band?.v ? t('Your workout opens on the band when you start it here. The band keeps every set, even far from the phone.') : null}>
      {!band?.v ? (
        <Row icon="link" iconTint="var(--acc)" title={t('Connect your Mi Band')}
          subtitle={working || t('Log sets, rest and pause from your wrist.')} accessory="chevron" onClick={job ? undefined : connect} />
      ) : <>
        <Row icon="link" iconTint="var(--acc)" title={t('Use the band when I train')} subtitle={band.on && ok === false ? bandProblem(code) : null}>
          <Switch checked={!!band.on} onChange={setBandOn} />
        </Row>
        <Row icon="download" iconTint="var(--blue)" title={band.v < bundled ? t('Update openGym on the band') : t('Install it on the band again')}
          subtitle={working} accessory="chevron" onClick={job ? undefined : key ? installBand : connect} />
        <Row icon="trash" iconTint="var(--red)" title={t('Forget the band')} danger onClick={job ? undefined : () => confirmSheet({
          title: t('Forget the band?'), message: t('Deletes its key from this phone. Your workouts stay.'), confirmText: t('Forget'), danger: true, onConfirm: forgetBand
        })} />
      </>}
    </Section>
  )
}
