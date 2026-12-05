package com.primaplatinumtech.guard;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The on-duty heartbeat that keeps sending with the screen locked (DutyBeatService).
        registerPlugin(DutyBeatPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
