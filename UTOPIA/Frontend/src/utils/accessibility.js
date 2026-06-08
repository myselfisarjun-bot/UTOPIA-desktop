export const activateOnEnterOrSpace = (handler) => (event) => {
  if (event.currentTarget !== event.target) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  handler(event);
};
