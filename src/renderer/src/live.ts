import { useCallback, useEffect, useRef, useState } from 'react'
import type { Topic } from '../../shared/types'

/** Veriyi getirir ve ilgili konu değiştikçe tazeler. */
export function useLive<T>(topics: Topic[], load: () => Promise<T>, deps: unknown[] = []): T | undefined {
  const [value, setValue] = useState<T>()
  const latest = useRef(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const refresh = useCallback(async () => {
    const turn = ++latest.current
    const next = await load()
    if (turn === latest.current) setValue(next)
  }, deps)
  useEffect(() => {
    void refresh()
    return window.api.onChange((changed) => {
      if (changed.some((t) => topics.includes(t))) void refresh()
    })
  }, [refresh])
  return value
}
