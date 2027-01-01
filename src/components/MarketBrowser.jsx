import { useState } from 'react'

function group(type) {
  if (type === 'team_place_exact') return 'Места команд'
  if (type === 'team_score_exact') return 'Вопросы команд'
  if (type.includes('city') || type === 'riga_top3') return 'Города'
  return 'Победители'
}

export default function MarketBrowser({ markets, children }) {
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const groups = ['Победители', 'Города', 'Вопросы команд', 'Места команд']
    .filter(label => markets.some(m => group(m.type) === label))
  const current = groups.includes(selected) ? selected : groups[0]
  const term = query.trim().toLowerCase()
  const visible = markets.filter(m => term
    ? m.title.toLowerCase().includes(term)
    : group(m.type) === current)

  return (
    <div className="market-list">
      <div className="market-filter">
        {groups.map(label => (
          <button type="button" key={label} aria-pressed={!term && current === label}
            onClick={() => { setSelected(label); setQuery('') }}>
            {label}
          </button>
        ))}
        <input type="search" aria-label="Поиск по всем ставкам"
          placeholder="Команда или ставка" value={query}
          onChange={e => setQuery(e.target.value)} />
      </div>
      {visible.length ? visible.map(children) : <p className="muted">Ничего не найдено</p>}
    </div>
  )
}
