/*
 * SPDX-FileCopyrightText: 2026 pokerogue-coop contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { BaseSettingsUiHandler } from "#ui/base-settings-ui-handler";
import { experimentalSettingsUiItems } from "#ui/settings-ui-items";

/** Co-op fork (D53): the Experimental tab of the settings */
export class SettingsExperimentalUiHandler extends BaseSettingsUiHandler {
  constructor() {
    super("experimental", experimentalSettingsUiItems);
  }
}
