// Adaptador OpenRouter API. Aceita somente modelos :free com preço zero.

import { maskSecret, ProviderError } from '../core/errors.ts';
import {
  createDeadline,
  extractErrorMessage,
  httpFetch,
  readJsonSafely,
  syncRemoteModels,
  toTransportError,
} from '../core/registry.ts';
