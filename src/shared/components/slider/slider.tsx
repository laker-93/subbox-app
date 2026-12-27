import type { SliderProps as MantineSliderProps } from '@mantine/core';

import { Slider as MantineSlider } from '@mantine/core';
import { forwardRef, useRef } from 'react';

import styles from './slider.module.css';

export interface SliderProps extends MantineSliderProps {}

export const Slider = forwardRef<HTMLDivElement, SliderProps>(
    ({ classNames, onChange, onChangeEnd, style, ...props }, ref) => {
        // Mantine works out where a press landed on the next animation frame, but reports its
        // release straight away. A press shorter than a frame (a tap on a trackpad, a click while
        // the page is busy) therefore ended with the value from the time before: on the seek bar,
        // the start of the track. So the end waits for that frame, and reports what it found.
        const changedTo = useRef<null | number>(null);

        return (
            <MantineSlider
                classNames={{
                    bar: styles.bar,
                    label: styles.label,
                    thumb: styles.thumb,
                    track: styles.track,
                    ...classNames,
                }}
                onChange={(value) => {
                    changedTo.current = value;
                    onChange?.(value);
                }}
                onChangeEnd={
                    onChangeEnd &&
                    ((value) =>
                        requestAnimationFrame(() => onChangeEnd(changedTo.current ?? value)))
                }
                ref={ref}
                style={{
                    ...style,
                }}
                {...props}
            />
        );
    },
);
