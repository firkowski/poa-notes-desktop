import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {PanelList} from './panelList.js';

export default class PoaNotesExtension extends Extension {
    enable() {
        this._panelList = new PanelList(this);
        Main.panel.addToStatusArea(this.uuid, this._panelList);
    }

    disable() {
        this._panelList.destroy();
        this._panelList = null;
    }
}
