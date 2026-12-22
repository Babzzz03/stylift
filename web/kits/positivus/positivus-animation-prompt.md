Recreate the motion of the Positivus landing page. The design is flat and tactile (thick dark outlines, a hard 0 5px 0 #191a23 shadow under cards), so motion is short and only on things you touch. Every transition uses the ease cubic-bezier(0.4, 0, 0.2, 1).

- Dark primary button ("Book a consultation"): on hover it grows to 1.05 scale and its fill turns lime (#b9ff66) with black text, over 0.2s.
- Lime button: on hover it grows to 1.05 scale and turns white, over 0.2s.
- Outlined button ("Request a quote"): on hover the fill turns black and the text white.
- Client logos: shown in greyscale; the one under the pointer fades to full colour over 0.2s.
- Working process: an accordion of rounded cards, 160px tall when closed. Opening one grows it to fit its text over 0.5s (all properties transition), and its round plus icon turns over 0.3s.
- Testimonials: a horizontal carousel of speech-bubble cards on the dark band, with previous and next arrows and dots below.
- No entrance or scroll animations: the page is calm until you hover or click.
- Respect prefers-reduced-motion: keep the colour changes, drop the scaling and sliding.
