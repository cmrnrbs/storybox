const list = new Intl.ListFormat('tr', { type: 'conjunction' })

/** "ayse, can ve 4 kişi daha" */
export const nameList = (names: string[], most = 3) =>
  list.format(names.length > most ? [...names.slice(0, most - 1), `${names.length - most + 1} kişi daha`] : names)
