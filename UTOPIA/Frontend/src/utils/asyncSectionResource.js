const DEFAULT_ERROR_MESSAGE = 'This section is unavailable right now.';
const EMPTY_ARRAY = Object.freeze([]);

const normalizeItems = (items) => (Array.isArray(items) ? items : []);

const freezeSnapshot = (snapshot) => Object.freeze({
  status: snapshot.status,
  data: snapshot.data,
  error: snapshot.error,
});

export const createAsyncSectionResource = ({
  load,
  errorMessage = DEFAULT_ERROR_MESSAGE,
  initialData = EMPTY_ARRAY,
}) => {
  if (typeof load !== 'function') {
    throw new Error('createAsyncSectionResource requires a load function.');
  }

  const listeners = new Set();
  let inFlight = null;
  let snapshot = freezeSnapshot({
    status: 'idle',
    data: normalizeItems(initialData),
    error: '',
  });

  const emit = (nextSnapshot) => {
    snapshot = freezeSnapshot({
      ...snapshot,
      ...nextSnapshot,
    });
    listeners.forEach((listener) => listener());
  };

  const resolveErrorMessage = (error) => (
    typeof errorMessage === 'function'
      ? errorMessage(error)
      : errorMessage
  ) || DEFAULT_ERROR_MESSAGE;

  const loadResource = () => {
    if (inFlight) return inFlight;

    if (snapshot.status === 'success' || snapshot.status === 'empty') {
      return Promise.resolve(snapshot);
    }

    emit({ status: 'loading', error: '' });

    inFlight = Promise.resolve()
      .then(load)
      .then((items) => {
        const data = normalizeItems(items);
        emit({
          status: data.length > 0 ? 'success' : 'empty',
          data,
          error: '',
        });
        return snapshot;
      })
      .catch((error) => {
        emit({
          status: 'error',
          data: EMPTY_ARRAY,
          error: resolveErrorMessage(error),
        });
        return snapshot;
      })
      .finally(() => {
        inFlight = null;
      });

    return inFlight;
  };

  const reload = () => {
    if (inFlight) return inFlight;
    emit({ status: 'idle', data: EMPTY_ARRAY, error: '' });
    return loadResource();
  };

  return {
    getSnapshot: () => snapshot,
    load: loadResource,
    reload,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};
