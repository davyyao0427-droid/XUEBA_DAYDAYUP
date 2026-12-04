package cn.xueba.forest;

import com.cocos.lib.GlobalObject;

/** Android density for the standalone forest, which has no App launch file. */
public final class ForestDisplay {
    public static float density() {
        return GlobalObject.getActivity().getResources().getDisplayMetrics().density;
    }
}
