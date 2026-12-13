package app.ourplace.together;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(android.os.Bundle state) {
        registerPlugin(RoomPlugin.class);
        super.onCreate(state);
    }
}
