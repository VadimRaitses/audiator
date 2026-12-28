// Keep the playing song at the front when shuffling mid-track.
export function shuffled(ids:string[], current?:string) {
  const order = ids.filter(id=>id!==current)
  for (let i=order.length-1; i>0; i--) {
    const j = Math.floor(Math.random()*(i+1))
    ;[order[i],order[j]] = [order[j],order[i]]
  }
  if (current && ids.includes(current)) order.unshift(current)
  return order
}

export function adjacent(order:string[], current:string, direction:1|-1, automatic=false) {
  const index = order.indexOf(current)
  if (index < 0 || (automatic && index===order.length-1)) return undefined
  return order[(index+direction+order.length)%order.length]
}
