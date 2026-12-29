export function googleSearch(query:string) {
  return 'https://www.google.com/search?q='+encodeURIComponent(query)
}

export function MusicLink({artist,album}:{artist?:string,album?:string}) {
  const label = album || artist
  if (!label) return null
  const query = [artist,album,album?'album':'music artist'].filter(Boolean).join(' ')
  return <a className="music-link" href={googleSearch(query)}
    target="_blank" rel="noopener noreferrer" title={'Search Google for '+query}>{label}</a>
}
