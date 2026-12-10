package com.kaanyusufcotuk.elma.git;

/** Progress of a long native step, reported to the app's screens. */
public interface Progress {
    Progress NONE = (phase, done, total) -> {};

    /** @param total 0 when unknown */
    void update(String phase, long done, long total);

    /** A line of GitHub's own progress ("Counting objects: 45% (100/220)"), shown as it comes. */
    default void message(String text) {}
}
