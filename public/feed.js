(() => {
  const form = document.querySelector('.filters');
  const sport = form?.querySelector('[name="sport"]');
  const team = form?.querySelector('[name="team"]');
  if (sport && team) {
    const updateTeams = () => {
      for (const option of team.options) {
        const available = !option.value || !sport.value || option.dataset.sport === sport.value;
        option.hidden = !available;
        option.disabled = !available;
      }
      if (team.selectedOptions[0]?.disabled) team.value = '';
    };
    sport.addEventListener('change', updateTeams);
    updateTeams();
  }

  const feed = document.querySelector('.feed');
  const pagination = document.querySelector('.pagination');
  let next = pagination?.querySelector('.next-page');
  if (!feed || !next || !('IntersectionObserver' in window)) return;

  const status = pagination.querySelector('.load-status');
  const seen = new Set([...document.querySelectorAll('[data-article-id]')].map(el => el.dataset.articleId));
  let loading = false;
  let observer;
  const load = async () => {
    if (loading || !next) return;
    loading = true;
    status.textContent = 'Loading more stories…';
    try {
      const response = await fetch(next.href, { headers: { 'Accept': 'text/html' } });
      if (!response.ok) throw new Error('Unable to load the next page');
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      for (const story of html.querySelectorAll('.feed .story')) {
        if (!seen.has(story.dataset.articleId)) {
          seen.add(story.dataset.articleId);
          feed.append(story);
        }
      }
      const following = html.querySelector('.next-page');
      if (following) {
        next.href = following.href;
        status.textContent = 'More stories loaded.';
      } else {
        observer.disconnect();
        next.remove();
        next = null;
        status.textContent = 'You have reached the end of the feed.';
      }
    } catch {
      observer.disconnect();
      status.textContent = 'Could not load more stories automatically. Use the link to try again.';
    } finally {
      loading = false;
      if (next && observer && status.textContent === 'More stories loaded.') {
        observer.unobserve(next);
        observer.observe(next);
      }
    }
  };
  observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) load(); }, {rootMargin: '300px'});
  observer.observe(next);
})();
