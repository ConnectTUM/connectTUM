import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Translation, TranslocoLoader } from '@jsverse/transloco';
import { Observable } from 'rxjs';

/**
 * Loads public translation dictionaries on demand from the origin-relative
 * `/i18n/` path. Coverage is defined by the dictionary keys and the UI that
 * references them. Fixed strings and user-entered values stay as supplied.
 */
@Injectable({ providedIn: 'root' })
export class TranslocoHttpLoader implements TranslocoLoader {
  private readonly http = inject(HttpClient);

  /**
   * Passes the JSON response and HTTP errors to Transloco. The application
   * configures English as the default and as the dictionary-load fallback.
   * A missing key in a loaded dictionary is displayed as the key itself.
   * An exhausted dictionary load can still fail in the consumer.
   */
  getTranslation(lang: string): Observable<Translation> {
    return this.http.get<Translation>(`/i18n/${lang}.json`);
  }
}
